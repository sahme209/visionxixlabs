/** What each self-service API key permission allows, in the words the cockpit and desktop app show. Pure. */
export const API_KEY_SCOPE_LABELS = [
  { id: "governance:request", label: "Request approvals and report outcomes (agents, CI)" },
  { id: "governance:read", label: "Check policy and read approval status" },
  { id: "pipeline:read", label: "Read pipeline runs and environment variables" },
  { id: "release_gate:read", label: "Read the release gate" },
  { id: "webhook:read", label: "Read webhook endpoints" },
  { id: "checks:report", label: "Report deployment check results (CI)" },
  { id: "config:read", label: "Read configuration as code (environments and checks)" },
  { id: "change:record", label: "Record change ticket approvals (Jira or ServiceNow automation)" },
  { id: "freeze:start", label: "Start a deployment freeze (incident tools; only an owner or admin can end one)" },
  { id: "policy:propose", label: "Propose policy changes (Terraform; a different admin approves in Governance)" },
  { id: "scim:provision", label: "Provision users from your identity provider (SCIM: Entra ID, Okta)" },
  { id: "audit:read", label: "Read the audit log (Splunk, Microsoft Sentinel, Datadog and other SIEM tools)" },
  { id: "audit:streams", label: "Stream the audit log to Splunk, Datadog or an HTTPS endpoint (owners and admins)" },
  { id: "change:submit", label: "Submit non-code changes (config, flags, policy, database, IAM) through the gates" },
  { id: "change:observe", label: "Deliver cloud and cluster audit records for bypass detection, and live status from the V19 Kubernetes agent" },
  { id: "change:contracts", label: "Set config contracts for change targets (owners and admins)" },
  { id: "change:tickets", label: "Raise, read and withdraw V19 change tickets (as the key's owner)" },
  { id: "deploy:request", label: "Request governed deployments from CI or scripts (every gate still applies)" },
  { id: "deploy:outputs", label: "Report deployment outputs and read the previous stage's" },
  { id: "deploy:annotate", label: "Tag deployments and add notes" },
  { id: "deploy:slots", label: "Book, read and cancel deploy calendar slots (as the key's owner)" },
  { id: "deploy:lanes", label: "Wait a turn to deploy and say when it is done (as the key's owner)" },
  { id: "slo:report", label: "Report SLO request counts from monitoring" },
  { id: "slo:manage", label: "Reset an environment's error budget with a reason (owners and admins)" },
  { id: "cert:read", label: "Read certificates and their expiry" },
  { id: "cert:manage", label: "Add and archive tracked certificates for the expiry gate (owners and admins)" },
  { id: "runbook:request", label: "Ask to run a runbook from an alert or script (a person always approves)" },
  { id: "secrets:read", label: "Let a running deployment read the V19 secrets its variables point at" },
  { id: "hosting:read", label: "Read V19 Hosting apps, releases, logs and domains (vxl host ls, inspect, logs, domains)" },
  { id: "hosting:variables", label: "Add, change or remove V19 Hosting app variables (vxl host env add, rm; owners and admins)" },
  { id: "usage:read", label: "Read AI usage records and monthly totals (FinOps and cost tools)" },
  { id: "flags:read", label: "Evaluate V19 Flags from your app (OpenFeature)" },
  { id: "watch:read", label: "Read V19 Watch services, checks, heartbeats and status pages" },
  { id: "watch:manage", label: "Manage V19 Watch checks, heartbeats and status page incidents" },
  { id: "flags:flip", label: "Request V19 Flags changes and report health signals (every change still passes its gates)" },
  { id: "badge:manage", label: "Create, rotate or revoke deployment status badges (owners and admins)" },
] as const;

type ScopeId = (typeof API_KEY_SCOPE_LABELS)[number]["id"];
/** The permissions grouped by what the key is for, so a person scans four short lists instead of one long one. Shared by the desktop app and the cockpit. */
const GROUPED_SCOPES: ReadonlyArray<{ title: string; scopes: readonly ScopeId[] }> = [
  { title: "AI agents and approvals", scopes: ["governance:request", "governance:read", "runbook:request", "policy:propose"] },
  { title: "CI and deployments", scopes: ["deploy:request", "deploy:outputs", "deploy:annotate", "deploy:slots", "deploy:lanes", "checks:report", "pipeline:read", "release_gate:read", "config:read", "secrets:read", "hosting:read", "hosting:variables", "badge:manage"] },
  { title: "Changes, incidents and reliability", scopes: ["change:submit", "change:record", "change:observe", "change:contracts", "change:tickets", "flags:flip", "flags:read", "watch:read", "watch:manage", "freeze:start", "slo:report", "slo:manage", "cert:read", "cert:manage"] },
  { title: "Audit, identity, cost and webhooks", scopes: ["audit:read", "audit:streams", "scim:provision", "usage:read", "webhook:read"] },
];
/** Any permission added later without a group still shows, under "Other", rather than silently disappearing. */
export const API_KEY_SCOPE_GROUPS: ReadonlyArray<{ title: string; scopes: readonly string[] }> = (() => {
  const grouped = new Set<string>(GROUPED_SCOPES.flatMap((g) => g.scopes));
  const other = API_KEY_SCOPE_LABELS.map((s) => s.id).filter((id) => !grouped.has(id));
  return other.length ? [...GROUPED_SCOPES, { title: "Other", scopes: other }] : GROUPED_SCOPES;
})();
/** One-click starting points for the most common keys. A person can still tick or untick anything after. */
export const API_KEY_SCOPE_PRESETS: ReadonlyArray<{ label: string; scopes: readonly ScopeId[] }> = [
  { label: "Coding agent", scopes: ["governance:read", "governance:request"] },
  { label: "CI pipeline", scopes: ["governance:read", "deploy:request", "deploy:outputs", "checks:report"] },
  { label: "SIEM export", scopes: ["audit:read"] },
];
