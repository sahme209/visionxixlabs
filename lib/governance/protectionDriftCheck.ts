import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { ingestObservedChanges } from "@/lib/changes/observedChangeStore";
import { resolveTenantScopedToken, parseRepositoryFullName } from "@/lib/connectors/github/resolveTenantScopedToken";
import { driftAuditRecord, protectedEnvironments, v19RuleState } from "./protectionDrift";

type ProtectedEnvironment = ReturnType<typeof protectedEnvironments>[number];

function shuffled<T>(items: T[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

const LOOKBACK_DAYS = 90;
const MAX_ENVIRONMENTS = 200;
/** Environments checked at once; each waits on GitHub for at most 10 s. */
export const PROTECTION_CHECK_CONCURRENCY = 5;
/** Stop starting new checks after this long, inside the route's 300 s limit. Unchecked ones are counted. */
export const PROTECTION_CHECK_BUDGET_MS = 180_000;

/**
 * The daily pass: for every GitHub environment that asked V19 for a decision in the last 90 days, check the V19
 * App is still one of its deployment protection rules. A missing rule is recorded once per removal as an
 * audit event and a webhook (`change.bypass_detected`), and as an unexplained observed change in any V19
 * environment tagged `cloud:gh-<owner>`, which puts it in the regulator pack.
 */
export async function checkProtectionDrift(now = new Date(), clock: () => number = Date.now): Promise<{ checked: number; missing: number; flagged: number; unknown: number; deferred: number }> {
  const appId = process.env.GITHUB_APP_ID?.trim() || null;
  const result = { checked: 0, missing: 0, flagged: 0, unknown: 0, deferred: 0 };
  if (!appId) return result;
  const rows = await prisma.inboundWebhookDelivery.findMany({
    where: { provider: "github", eventKind: "deployment_protection_rule", receivedAt: { gte: new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000) } },
    orderBy: { receivedAt: "desc" }, take: 5000, select: { organizationId: true, deliveryId: true, receivedAt: true, payloadJson: true },
  });
  // Random order, so a run cut short by the time budget does not always skip the same environments.
  const queue = shuffled(protectedEnvironments(rows.map((r) => ({ ...r, createdAt: r.receivedAt }))).slice(0, MAX_ENVIRONMENTS));
  const startedAt = clock();
  const worker = async () => {
    for (let env = queue.shift(); env; env = queue.shift()) {
      if (clock() - startedAt > PROTECTION_CHECK_BUDGET_MS) { result.deferred += 1; continue; }
      // One environment failing (a database read, a token lookup) must not stop the others.
      try { await checkOne(env); } catch { result.unknown += 1; }
    }
  };
  const checkOne = async (env: ProtectedEnvironment) => {
    const repo = parseRepositoryFullName(env.repository);
    if (!repo) return;
    const token = await resolveTenantScopedToken(env.organizationId, repo).catch(() => null);
    if (!token?.ok) { result.unknown += 1; return; }
    let body: unknown = null;
    try {
      const res = await fetch(`https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/environments/${encodeURIComponent(env.environment)}/deployment_protection_rules`, {
        headers: { Authorization: `Bearer ${token.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "v19-protection-check/1.0" },
        cache: "no-store", signal: AbortSignal.timeout(10_000),
      });
      // A deleted environment answers 404: its protection is gone too.
      body = res.status === 404 ? { custom_deployment_protection_rules: [] } : res.ok ? await res.json() : null;
    } catch { body = null; }
    result.checked += 1;
    const state = v19RuleState(body, appId);
    if (state === "unknown") { result.unknown += 1; return; }
    if (state === "present") return;
    result.missing += 1;
    const record = driftAuditRecord(env, now);
    const subjectId = String(record._document_id);
    // Once per removal: the same missing rule found again tomorrow is not a new finding.
    const seen = await prisma.auditEvent.findFirst({ where: { organizationId: env.organizationId, kind: "governance.protection_rule_missing", subjectId }, select: { id: true } }).catch(() => ({ id: "unknown" }));
    if (seen) return;
    result.flagged += 1;
    const summary = `V19's deployment protection rule is no longer on GitHub environment ${env.environment} in ${env.repository} (it last asked V19 on ${env.lastSeenAt.toISOString().slice(0, 10)}). Releases there now skip V19. Put the V19 App back under Settings → Environments → ${env.environment} → Deployment protection rules, or record why it was removed.`;
    try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: env.organizationId, kind: "governance.protection_rule_missing", subjectKind: "environment", subjectId, outcome: "rejected", summary, actorUserId: null, detailJson: { repository: env.repository, environment: env.environment, lastSeenAt: env.lastSeenAt.toISOString() } }); } catch { /* best-effort */ }
    try { await dispatchWebhookEvent({ organizationId: env.organizationId, eventKind: "change.bypass_detected", data: { provider: "github_audit", actor: record.actor, action: `github:${record.action}`, resource: `${env.repository}/environments/${env.environment}`, occurredAt: now.toISOString(), reason: summary }, fireImmediately: true }); } catch { /* best-effort */ }
    try { await ingestObservedChanges({ organizationId: env.organizationId, provider: "github_audit", records: [record], now }); } catch { /* best-effort */ }
  };
  await Promise.all(Array.from({ length: PROTECTION_CHECK_CONCURRENCY }, worker));
  return result;
}
