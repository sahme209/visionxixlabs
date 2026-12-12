/**
 * API-key scope kernel — Phase 394.
 *
 * Closed-union ApiKeyScope so the v1 surface can enforce "this key
 * can read evals but can't trigger pipeline runs" with compile-time
 * guarantees against typos.
 *
 * Scope grammar
 *   <resource>:<verb>
 *
 *   resource: pipeline | eval | release_gate | webhook | governance
 *   verb:     read | write | trigger | admin
 *
 * Wildcards (closed-union — explicitly listed, not parsed):
 *   "*"          — full access to every resource + verb
 *   "<r>:*"      — every verb on a single resource
 *
 * `assertScope` is the only place that interprets wildcards, so a
 * future scope addition can't accidentally widen an existing key.
 *
 * Pure / deterministic.
 */

export type ApiKeyScope =
  // Pipelines
  | "pipeline:read"
  | "pipeline:trigger"
  | "pipeline:*"
  // Evals
  | "eval:read"
  | "eval:write"
  | "eval:*"
  // Release gate (read-only — gates aren't user-controllable)
  | "release_gate:read"
  | "release_gate:*"
  // Webhooks
  | "webhook:read"
  | "webhook:write"
  | "webhook:admin"
  | "webhook:*"
  // Agent governance gateway (A10): read decisions, or request approvals and report outcomes
  | "governance:read"
  | "governance:request"
  | "governance:*"
  // Deployment checks: CI reports check results (evidence only; separate from agent governance keys)
  | "checks:report"
  | "checks:*"
  // Configuration as code: read environments, variables, sets and checks (Terraform data sources, CI)
  | "config:read"
  | "config:*"
  // Deployment freeze: incident tooling can start a freeze (tightens only); ending one stays with people
  | "freeze:start"
  | "freeze:*"
  // Policy as code: propose a policy file (Terraform, CI). Nothing applies until a different admin approves it.
  | "policy:propose"
  | "policy:*"
  // SCIM user provisioning from the company identity provider (Entra ID, Okta). Never grants a role by itself.
  | "scim:provision"
  | "scim:*"
  // Audit log read for SIEM tools (Splunk, Microsoft Sentinel, Datadog): read-only, no detail payloads.
  | "audit:read"
  // Audit log streaming: send the audit log to Splunk, Datadog or an HTTPS endpoint (owners and admins only)
  | "audit:streams"
  | "audit:*"
  // Change management: Jira or ServiceNow records a change ticket's state (approved, rejected, closed)
  | "change:record"
  // Universal change intake: submit any non-code change (config, flag, policy, database, IAM) for gates
  | "change:submit"
  // Bypass detection: deliver cloud and cluster audit-log records (CloudTrail, Azure, GCP, Kubernetes)
  | "change:observe"
  // Config contracts: set what a change target's content must look like (owners and admins only)
  | "change:contracts"
  // V19 change tickets from a pipeline: raise, read and withdraw V19-n tickets as the key's owner
  | "change:tickets"
  | "change:*"
  // Governed deploys from CI or scripts, acting as the key's owner; every deployment gate still applies
  | "deploy:request"
  // Deployment outputs: a deploy workflow reports values and reads the previous stage's
  | "deploy:outputs"
  // Deployment tags and notes: label deployments, add append-only notes, find deployments by tag
  | "deploy:annotate"
  // Deploy calendar: a pipeline books, reads and cancels deploy slots as the key's owner
  | "deploy:slots"
  // Deploy lanes: a pipeline waits its turn on an environment and says when it is done, as the key's owner
  | "deploy:lanes"
  | "deploy:*"
  // Service-level objectives: monitoring reports hourly good/total request counts per service
  | "slo:report"
  // Reset an environment's error budget with a reason (owners and admins only; audited)
  | "slo:manage"
  | "slo:*"
  // Certificate library: read certificates and their expiry; manage them (owners and admins only)
  | "cert:read"
  | "cert:manage"
  | "cert:*"
  // Deployment status badges: create, rotate or revoke public README badges (owners and admins only)
  | "badge:manage"
  // Runbook run requests from monitoring or ITSM: always wait for a person's approval
  | "runbook:request"
  | "runbook:*"
  // Built-in secrets store: a running deployment reads the secrets its variables point at. Must be
  // granted by name (no wildcard, not even "*", implies it); owners and admins only.
  | "secrets:read"
  // V19 Flags: evaluate flags from an app (OpenFeature / OFREP), read-only
  | "flags:read"
  // V19 Flags: request flag changes (each passes the environment's gates) and report release health signals
  | "flags:flip"
  | "flags:*"
  // V19 Watch from code: read services, checks, heartbeats and status pages (watch:read); add, change or remove them,
  // run a check now, post status page incidents and mute alerts (watch:manage, as the key owner, who must be allowed
  // to apply changes). Never alert destinations, never a rollback.
  | "watch:read"
  | "watch:manage"
  | "watch:*"
  // V19 Hosting from the terminal: apps, releases, release health, what changed and logs (read-only; never variable values)
  | "hosting:read"
  // V19 Hosting from the terminal: add, change or remove one app variable (vxl host env add, rm). Keys of owners and
  // admins only; never a V19 secret; applies from the next deploy; audited without the value.
  | "hosting:variables"
  // Usage export for FinOps tools: AI usage records and monthly totals (read-only; no prompts or identities)
  | "usage:read"
  // Catch-all (Enterprise only — admin route must verify before granting)
  | "*";

export type RequiredScope = Exclude<ApiKeyScope, "*" | `${string}:*`>;

const VALID_SCOPES: ReadonlySet<string> = new Set<ApiKeyScope>([
  "pipeline:read", "pipeline:trigger", "pipeline:*",
  "eval:read", "eval:write", "eval:*",
  "release_gate:read", "release_gate:*",
  "webhook:read", "webhook:write", "webhook:admin", "webhook:*",
  "governance:read", "governance:request", "governance:*",
  "checks:report", "checks:*",
  "config:read", "config:*",
  "freeze:start", "freeze:*",
  "policy:propose", "policy:*",
  "scim:provision", "scim:*",
  "audit:read", "audit:streams", "audit:*",
  "change:record", "change:submit", "change:observe", "change:contracts", "change:tickets", "change:*",
  "deploy:request", "deploy:outputs", "deploy:annotate", "deploy:slots", "deploy:lanes", "deploy:*",
  "slo:report", "slo:manage", "slo:*",
  "cert:read", "cert:manage", "cert:*",
  "badge:manage",
  "runbook:request", "runbook:*",
  "secrets:read",
  "usage:read",
  "hosting:read",
  "hosting:variables",
  "flags:read", "flags:flip", "flags:*",
  "watch:read", "watch:manage", "watch:*",
  "*",
]);

/**
 * Returns true iff `s` is a syntactically-valid known scope. Use this
 * at mint time to reject unknown scope strings BEFORE they hit the DB —
 * once stored, a typo'd scope would be a permanent denial bug.
 */
export function isValidScope(s: string): s is ApiKeyScope {
  return VALID_SCOPES.has(s);
}

/**
 * Filter + narrow an unknown array of strings to a typed array of
 * known scopes. Unknown entries are dropped, so the caller can use
 * the return value as the canonical scopes-to-persist list.
 */
export function normalizeScopes(input: ReadonlyArray<unknown>): ApiKeyScope[] {
  const out: ApiKeyScope[] = [];
  const seen = new Set<ApiKeyScope>();
  for (const s of input) {
    if (typeof s === "string" && isValidScope(s) && !seen.has(s)) {
      out.push(s);
      seen.add(s);
    }
  }
  return out;
}

/**
 * Check whether `granted` includes the authority implied by `required`.
 *
 * Matches in priority order:
 *   1. "*"                  — universal admin
 *   2. exact match
 *   3. "<resource>:*"       — wildcard verb on the same resource
 *
 * Returns:
 *   - { allowed: true }
 *   - { allowed: false, reason: "missing_scope", required }
 *
 * Used at every public-route entrypoint so the closed-union catches
 * typos at the call site.
 */
export interface ScopeAssertion {
  allowed: boolean;
  reason?: "missing_scope";
  required?: RequiredScope;
}

export function assertScope(
  required: RequiredScope,
  granted: ReadonlyArray<ApiKeyScope>,
): ScopeAssertion {
  if (granted.includes("*")) return { allowed: true };
  if (granted.includes(required)) return { allowed: true };

  // `pipeline:read` is covered by `pipeline:*`. Extract resource part.
  const sep = required.indexOf(":");
  if (sep > 0) {
    const wildcard = `${required.slice(0, sep)}:*` as ApiKeyScope;
    if (granted.includes(wildcard)) return { allowed: true };
  }

  return { allowed: false, reason: "missing_scope", required };
}
