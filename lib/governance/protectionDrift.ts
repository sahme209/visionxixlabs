/**
 * Protection drift (pure). V19 knows which GitHub environments it protects from the deployment_protection_rule
 * events GitHub sent it. If the V19 App later disappears from one of those environments, releases there skip
 * V19 silently, and GitHub's audit log records some of these removals only when they were made through the
 * API. V19's daily check asks GitHub for each environment's protection rules and turns a missing V19 rule into
 * a `github_audit` record, so it is flagged exactly like a removal read from the audit log.
 */

export interface ProtectedEnvironment { organizationId: string; repository: string; environment: string; lastDeliveryId: string; lastSeenAt: Date }

const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

/** The newest deployment_protection_rule delivery per workspace, repository and environment. */
export function protectedEnvironments(rows: ReadonlyArray<{ organizationId: string; deliveryId: string; createdAt: Date; payloadJson: unknown }>): ProtectedEnvironment[] {
  const latest = new Map<string, ProtectedEnvironment>();
  for (const row of rows) {
    const p = row.payloadJson && typeof row.payloadJson === "object" ? (row.payloadJson as Record<string, unknown>) : {};
    const repository = typeof (p.repository as Record<string, unknown> | undefined)?.full_name === "string" ? String((p.repository as Record<string, unknown>).full_name) : "";
    const environment = typeof p.environment === "string" ? p.environment : "";
    if (!REPO.test(repository) || !environment || environment.length > 255 || row.organizationId === "system") continue;
    const key = `${row.organizationId}\n${repository.toLowerCase()}\n${environment}`;
    const prev = latest.get(key);
    if (!prev || prev.lastSeenAt < row.createdAt) latest.set(key, { organizationId: row.organizationId, repository: repository.toLowerCase(), environment, lastDeliveryId: row.deliveryId, lastSeenAt: row.createdAt });
  }
  return [...latest.values()].sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime());
}

/**
 * Reads GitHub's "list deployment protection rules for an environment" response. `present` when the V19 App
 * (by app id) is an enabled rule, `missing` when it isn't, `unknown` when the answer can't be read.
 */
export function v19RuleState(response: unknown, appId: string | null): "present" | "missing" | "unknown" {
  if (!appId || !/^\d+$/.test(appId)) return "unknown";
  const r = response && typeof response === "object" ? (response as Record<string, unknown>) : null;
  const rules = r && Array.isArray(r.custom_deployment_protection_rules) ? r.custom_deployment_protection_rules : null;
  if (!rules) return "unknown";
  const ours = rules.some((x) => {
    const rule = x && typeof x === "object" ? (x as Record<string, unknown>) : {};
    const app = rule.app && typeof rule.app === "object" ? (rule.app as Record<string, unknown>) : {};
    return String(app.id ?? "") === appId && rule.enabled !== false;
  });
  return ours ? "present" : "missing";
}

/** The record V19 files for a missing rule. One per removal: the id names the last delivery V19 saw before it. */
export function driftAuditRecord(env: ProtectedEnvironment, now: Date): Record<string, unknown> {
  return {
    _document_id: `v19-drift:${env.repository}:${env.environment}:${env.lastDeliveryId}`.slice(0, 300),
    "@timestamp": now.getTime(),
    action: "v19.protection_rule_missing",
    actor: "unknown (found by V19's daily protection check)",
    repo: env.repository,
    environment_name: env.environment,
  };
}
