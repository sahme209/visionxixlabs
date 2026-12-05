/**
 * Bypass detection (pure). Normalizes change events from cloud and cluster audit logs and decides
 * whether V19 explains each one. Most large outages of the last years (CrowdStrike, Rogers, Meta 2021,
 * several cloud-provider incidents) came from changes that never went through the code pipeline; an
 * unexplained production change is the earliest signal that a change bypassed every gate.
 *
 * Environments opt in with a `cloud:` tag naming the account they own:
 *   cloud:aws-<account id>   cloud:azure-<subscription id>   cloud:gcp-<project id>   cloud:k8s-<cluster name>
 *   cloud:ld-<LaunchDarkly project key>-<environment key>   cloud:cf-<Cloudflare account id>
 *   cloud:gh-<GitHub organization or user>
 * and name their deployment identities with `deployer:<role or principal name>` tags.
 */

export const OBSERVED_PROVIDERS = ["aws_cloudtrail", "azure_activity", "gcp_audit", "kubernetes_audit", "launchdarkly_audit", "cloudflare_audit", "github_audit"] as const;
export type ObservedProvider = (typeof OBSERVED_PROVIDERS)[number];

export interface NormalizedChangeEvent {
  provider: ObservedProvider;
  eventId: string;
  occurredAt: Date;
  actor: string;
  action: string;
  resource: string;
  /** The `cloud:` tag value that owns the event, e.g. "aws-123456789012". */
  scope: string;
  /** The event removed or overrode a protection V19 relies on: no V19 activity can explain it. */
  weakensProtection?: boolean;
}

/**
 * GitHub audit-log actions that remove or override the protections V19 relies on: the V19 App's deployment
 * protection rule on an environment, the environment itself, branch protection and rulesets, and an admin
 * overriding branch protection. `v19.protection_rule_missing` is V19's own daily check finding the V19 App
 * gone from an environment it used to protect (GitHub logs some of these changes only for API calls).
 */
export const GITHUB_PROTECTION_ACTIONS: Record<string, string> = {
  "environment.remove_protection_rule": "removed a deployment protection rule from the environment",
  "environment.update_protection_rule": "changed a deployment protection rule on the environment",
  "environment.delete": "deleted the environment and its protection rules",
  "protected_branch.destroy": "turned off branch protection",
  "protected_branch.policy_override": "overrode branch protection as an administrator",
  "protected_branch.authorized_users_teams": "changed who may bypass branch protection",
  "repository_ruleset.destroy": "deleted a repository ruleset",
  "repository_ruleset.update": "changed a repository ruleset",
  "v19.protection_rule_missing": "V19's deployment protection rule is no longer on the environment",
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const date = (v: unknown): Date | null => { const s = str(v); if (!s) return null; const d = new Date(s); return Number.isNaN(d.getTime()) ? null : d; };
const READ_VERB = /^(get|list|describe|head|lookup|search|batchget|select|scan|query|watch)/i;

/**
 * One event from a provider's native log record, or null when it isn't a change (reads, failures,
 * dry runs) or can't be attributed. `cluster` names the Kubernetes cluster (audit events don't).
 */
export function normalizeEvent(provider: ObservedProvider, raw: unknown, context: { cluster?: string } = {}): NormalizedChangeEvent | null {
  const r = obj(raw);
  if (provider === "aws_cloudtrail") {
    const eventId = str(r.eventID); const occurredAt = date(r.eventTime); const action = str(r.eventName); const account = str(r.recipientAccountId);
    if (!eventId || !occurredAt || !action || !account) return null;
    if (r.readOnly === true || READ_VERB.test(action) || str(r.errorCode)) return null;
    const ui = obj(r.userIdentity);
    // The session ARN (assumed-role/<Role>/<session>) names both the role and who is using it; the issuer
    // role ARN alone would make every person who assumes the role look the same.
    const actor = str(ui.arn) ?? str(obj(obj(ui.sessionContext).sessionIssuer).arn) ?? str(ui.principalId) ?? "unknown";
    const resources = Array.isArray(r.resources) ? r.resources.map((x) => str(obj(x).ARN)).filter(Boolean) : [];
    const resource = resources[0] ?? `${str(r.eventSource) ?? "aws"}:${action}`;
    return { provider, eventId, occurredAt, actor, action: `${str(r.eventSource) ?? "aws"}:${action}`, resource: resource!, scope: `aws-${account}` };
  }
  if (provider === "azure_activity") {
    const eventId = str(r.eventDataId) ?? str(r.id); const occurredAt = date(r.eventTimestamp) ?? date(r.time);
    const op = str(obj(r.operationName).value) ?? str(r.operationName);
    const resourceId = str(r.resourceId);
    if (!eventId || !occurredAt || !op || !resourceId) return null;
    if (/\/read$/i.test(op) || /\/action$/i.test(op) && /list/i.test(op)) return null;
    const status = str(obj(r.status).value) ?? str(r.status);
    if (status && !/^(succeeded|accepted|started)$/i.test(status)) return null;
    const sub = str(r.subscriptionId) ?? /\/subscriptions\/([^/]+)/i.exec(resourceId)?.[1] ?? null;
    if (!sub) return null;
    return { provider, eventId, occurredAt, actor: str(r.caller) ?? "unknown", action: op, resource: resourceId, scope: `azure-${sub.toLowerCase()}` };
  }
  if (provider === "gcp_audit") {
    const p = obj(r.protoPayload);
    const eventId = str(r.insertId); const occurredAt = date(r.timestamp); const action = str(p.methodName);
    const project = str(obj(obj(r.resource).labels).project_id) ?? /projects\/([^/]+)/.exec(str(r.logName) ?? "")?.[1] ?? null;
    if (!eventId || !occurredAt || !action || !project) return null;
    if (/data_access/.test(str(r.logName) ?? "") || READ_VERB.test(action.split(".").pop() ?? "")) return null;
    if (obj(p.status).code !== undefined && obj(p.status).code !== 0) return null;
    return { provider, eventId, occurredAt, actor: str(obj(p.authenticationInfo).principalEmail) ?? "unknown", action, resource: str(p.resourceName) ?? action, scope: `gcp-${project.toLowerCase()}` };
  }
  if (provider === "launchdarkly_audit") {
    // A LaunchDarkly audit log entry (REST /api/v2/auditlog or an audit-log webhook). Only entries scoped
    // to one environment ("proj/<p>:env/<e>:flag/<key>") can be attributed; project-wide edits are skipped.
    const eventId = str(r._id); const ms = typeof r.date === "number" ? r.date : null;
    const occurredAt = ms !== null && Number.isFinite(ms) ? new Date(ms) : date(r.date);
    const resources = Array.isArray(obj(r.target).resources) ? (obj(r.target).resources as unknown[]).map(str).filter((x): x is string => !!x) : [];
    const accesses = Array.isArray(r.accesses) ? r.accesses.map((a) => str(obj(a).action)).filter((x): x is string => !!x) : [];
    const action = accesses[0] ?? str(r.titleVerb);
    if (!eventId || !occurredAt || Number.isNaN(occurredAt.getTime()) || !action) return null;
    if (/^(get|list|view|read)/i.test(action)) return null;
    const scoped = resources.map((res) => ({ res, m: /(?:^|:)proj\/([^:;/]+)(?:;[^:]*)?:env\/([^:;/]+)/.exec(res) })).find((x) => x.m);
    if (!scoped?.m) return null;
    const member = obj(r.member); const token = obj(r.token); const app = obj(r.app);
    const actor = str(member.email) ?? (str(token.name) ? `token:${str(token.name)}` : null) ?? (str(app.name) ? `app:${str(app.name)}` : null) ?? "unknown";
    const flag = /:flag\/([^:;]+)/.exec(scoped.res)?.[1] ?? str(r.name) ?? str(r.kind) ?? "launchdarkly";
    return { provider, eventId, occurredAt, actor, action: `launchdarkly:${action}`, resource: `${str(r.kind) ?? "flag"}/${flag}`, scope: `ld-${scoped.m[1].toLowerCase()}-${scoped.m[2].toLowerCase()}` };
  }
  if (provider === "cloudflare_audit") {
    // A Cloudflare audit log record from a Logpush job: audit_logs_v2 (AuditLogID, ActionTimestamp, ActorEmail,
    // AccountID…) or the older audit_logs dataset (ID, When, ActionResult as a boolean, OwnerID).
    const eventId = str(r.AuditLogID) ?? str(r.ID); const occurredAt = date(r.ActionTimestamp) ?? date(r.When);
    const action = str(r.ActionType); const account = str(r.AccountID) ?? str(r.OwnerID);
    if (!eventId || !occurredAt || !action || !account || !/^[0-9a-f]{32}$/i.test(account)) return null;
    if (/^(view|get|list|read|search|download|export|login|logout)/i.test(action)) return null;
    const result = r.ActionResult;
    if (!(result === true || (typeof result === "string" && /^success/i.test(result)))) return null;
    const type = str(r.ResourceType) ?? str(r.ResourceProduct) ?? "resource";
    const id = str(r.ResourceID);
    const zone = str(r.ZoneName);
    const resource = `${zone ? `${zone}/` : ""}${type}${id ? `/${id}` : ""}`;
    return { provider, eventId, occurredAt, actor: str(r.ActorEmail) ?? str(r.ActorID) ?? "unknown", action: `cloudflare:${str(r.ResourceProduct) ? `${str(r.ResourceProduct)}.` : ""}${action}`, resource, scope: `cf-${account.toLowerCase()}` };
  }
  if (provider === "github_audit") {
    // A GitHub audit log entry (REST /orgs/{org}/audit-log, audit log streaming, or V19's own drift check).
    // Only the actions that weaken V19's protection are kept; everything else in the log is not a change here.
    const eventId = str(r._document_id) ?? str(r.document_id);
    const ts = typeof r["@timestamp"] === "number" ? r["@timestamp"] : typeof r.created_at === "number" ? r.created_at : null;
    const occurredAt = ts !== null && Number.isFinite(ts) ? new Date(ts) : date(r.created_at) ?? date(r["@timestamp"]);
    const action = str(r.action);
    const repo = str(r.repo) ?? str(r.repository);
    const owner = str(r.org) ?? str(r.user) ?? (repo && repo.includes("/") ? repo.split("/")[0] : null);
    if (!eventId || !occurredAt || Number.isNaN(occurredAt.getTime()) || !action || !owner || !(action in GITHUB_PROTECTION_ACTIONS)) return null;
    const environment = action.startsWith("environment.") || action.startsWith("v19.") ? str(r.environment_name) ?? str(r.name) : null;
    const target = environment ? `environments/${environment}` : str(r.name) ? `${action.startsWith("protected_branch.") ? "branches" : "rulesets"}/${str(r.name)}` : null;
    const resource = [repo ?? owner, target].filter(Boolean).join("/");
    return { provider, eventId, occurredAt, actor: str(r.actor) ?? "unknown", action: `github:${action}`, resource, scope: `gh-${owner.toLowerCase()}`, weakensProtection: true };
  }
  // kubernetes_audit
  const eventId = str(r.auditID); const occurredAt = date(r.stageTimestamp) ?? date(r.requestReceivedTimestamp); const verb = str(r.verb);
  const cluster = context.cluster?.trim().toLowerCase();
  if (!eventId || !occurredAt || !verb || !cluster) return null;
  if (!/^(create|update|patch|delete|deletecollection)$/i.test(verb)) return null;
  if (r.stage && r.stage !== "ResponseComplete") return null;
  const code = obj(r.responseStatus).code;
  if (typeof code === "number" && code >= 400) return null;
  const ref = obj(r.objectRef);
  const resource = [str(ref.namespace), str(ref.resource), str(ref.name)].filter(Boolean).join("/") || "cluster";
  return { provider, eventId, occurredAt, actor: str(obj(r.user).username) ?? "unknown", action: `${verb.toLowerCase()} ${str(ref.resource) ?? ""}`.trim(), resource, scope: `k8s-${cluster}` };
}

/** The environment whose `cloud:` tag owns the event, or null when no environment watches that account. */
/**
 * An Azure Event Grid event from an Azure subscription system topic (Microsoft.Resources.Resource*Success,
 * Event Grid schema) as the Activity Log record shape the azure_activity normalizer reads. Other event
 * types, including failures and cancels, return null. The caller comes from the token claims (UPN, then
 * name), or the principal ID in the authorization evidence for service principals.
 */
export function eventGridToActivityRecord(raw: unknown): Record<string, unknown> | null {
  const e = obj(raw);
  const type = str(e.eventType);
  if (!type || !/^Microsoft\.Resources\.Resource(Write|Delete|Action)Success$/.test(type)) return null;
  const data = obj(e.data);
  const claims = obj(data.claims);
  const evidence = obj(obj(data.authorization).evidence);
  const caller = str(claims["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/upn"]) ?? str(claims["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name"]) ?? str(claims.appid) ?? str(evidence.principalId);
  return {
    eventDataId: str(e.id), eventTimestamp: str(e.eventTime), operationName: str(data.operationName),
    resourceId: str(data.resourceUri) ?? str(e.subject), status: str(data.status) ?? "Succeeded",
    subscriptionId: str(data.subscriptionId), ...(caller ? { caller } : {}),
  };
}

export function environmentForScope(environments: ReadonlyArray<{ id: string; tags: readonly string[] }>, scope: string): string | null {
  const match = environments.find((e) => e.tags.includes(`cloud:${scope.toLowerCase()}`));
  return match?.id ?? null;
}

/** V19 activity around the event: deployments and governed changes in the environment. */
export interface V19Activity { kind: "deployment" | "governed_change"; id: string; startedAt: Date; endedAt: Date | null; executorIdentity?: string | null }

/** Window around a V19 deployment or change in which its cloud effects are expected. */
export const EXPLAIN_BEFORE_MINUTES = 5;
export const EXPLAIN_AFTER_MINUTES = 30;

function actorMatches(actor: string, name: string): boolean {
  const a = actor.toLowerCase(); const n = name.toLowerCase();
  if (!n) return false;
  if (a === n) return true;
  // Role/principal name as a path or email segment: .../assumed-role/<name>/..., <name>@project.iam...
  return a.split(/[/:@]/).includes(n);
}

/**
 * A governed change explains an event only when it named the exact identity that acted: the whole
 * principal (ARN, email, service account), or a role-and-session path ("assumed-role/Deployer/v19-42")
 * that the actor ends with. A bare word such as "assumed-role" or a role name alone explains nothing,
 * so a person who assumed some other role can't hide behind an approved change.
 */
export function executorMatches(actor: string, executor: string): boolean {
  const a = actor.trim().toLowerCase(); const e = executor.trim().toLowerCase();
  if (!isSpecificExecutor(e)) return false;
  if (a === e || a.endsWith(`/${e}`) || a.endsWith(`:${e}`)) return true;
  // "role/Deployer" (or its ARN) covers sessions of exactly that role: assumed-role/Deployer/<any session>.
  const role = /(?:^|:)role\/([^/]+)$/.exec(e)?.[1];
  return Boolean(role && a.includes(`:assumed-role/${role}/`));
}

/** At least two meaningful parts (role/session, user@domain, arn:…): a single word names nobody in particular. */
export function isSpecificExecutor(executor: string): boolean {
  const parts = executor.trim().split(/[/:@]/).filter((p) => p.length > 0);
  return parts.length >= 2 && !/^(assumed-role|role|user|root|service-account|serviceaccount)$/i.test(parts[parts.length - 1]);
}

export type Explanation = { explained: true; by: "deployment" | "governed_change"; id: string; reason: string } | { explained: false; reason: string };

export function explainEvent(input: { event: NormalizedChangeEvent; deployerNames: readonly string[]; activity: readonly V19Activity[] }): Explanation {
  // Removing or overriding the protection V19 relies on is never explained by a deployment, even one running.
  if (input.event.weakensProtection) {
    const what = GITHUB_PROTECTION_ACTIONS[input.event.action.replace(/^github:/, "")] ?? "weakened a protection V19 relies on";
    return { explained: false, reason: `${what}: releases there can now skip V19. Put the protection back, or record why it was removed` };
  }
  const t = input.event.occurredAt.getTime();
  const inWindow = (a: V19Activity) => t >= a.startedAt.getTime() - EXPLAIN_BEFORE_MINUTES * 60_000 && t <= (a.endedAt ?? a.startedAt).getTime() + EXPLAIN_AFTER_MINUTES * 60_000;
  // A governed change that names this exact executor and was applied around this time explains it.
  const change = input.activity.find((a) => a.kind === "governed_change" && a.executorIdentity && executorMatches(input.event.actor, a.executorIdentity) && inWindow(a));
  if (change) return { explained: true, by: "governed_change", id: change.id, reason: `applied through V19 change ${change.id}` };
  const isDeployer = input.deployerNames.some((n) => actorMatches(input.event.actor, n));
  if (isDeployer) {
    const deployment = input.activity.find((a) => a.kind === "deployment" && inWindow(a));
    if (deployment) return { explained: true, by: "deployment", id: deployment.id, reason: `made by the deployment identity during V19 deployment ${deployment.id}` };
    return { explained: false, reason: "the deployment identity changed production with no V19 deployment running (a pipeline was run outside V19, or its credentials were used by hand)" };
  }
  return { explained: false, reason: "made by an identity that is not a V19 deployment identity, with no matching V19 change" };
}
