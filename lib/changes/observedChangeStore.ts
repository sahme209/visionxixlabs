import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { EXPLAIN_AFTER_MINUTES, EXPLAIN_BEFORE_MINUTES, environmentForScope, explainEvent, normalizeEvent, type ObservedProvider, type V19Activity } from "./observedChange";

export interface IngestSummary { received: number; changes: number; ignored: number; unwatched: number; duplicates: number; explained: number; unexplained: number; unexplainedIds: string[] }

/**
 * Ingest audit-log records from one provider (IO boundary). Each change event on a watched account is
 * matched against V19 deployments and governed changes; unexplained ones are recorded, audited and
 * announced (`change.bypass_detected`). Re-delivering the same records is safe (unique by event id).
 */
export async function ingestObservedChanges(input: { organizationId: string; provider: ObservedProvider; records: readonly unknown[]; cluster?: string; now: Date }): Promise<{ ok: true; summary: IngestSummary } | { ok: false; error: "changes_unavailable" }> {
  const summary: IngestSummary = { received: input.records.length, changes: 0, ignored: 0, unwatched: 0, duplicates: 0, explained: 0, unexplained: 0, unexplainedIds: [] };
  const events = input.records.map((r) => normalizeEvent(input.provider, r, input.cluster ? { cluster: input.cluster } : {}));
  const changes = events.filter((e): e is NonNullable<typeof e> => e !== null);
  summary.ignored = events.length - changes.length;
  summary.changes = changes.length;
  if (changes.length === 0) return { ok: true, summary };
  try {
    // Only the environments that watch these accounts, so a fleet of thousands of environments can't push the
    // owner of an account past a read limit and make its changes look unwatched.
    const scopeTags = [...new Set(changes.map((c) => `cloud:${c.scope.toLowerCase()}`))];
    const environments = await prisma.environment.findMany({ where: { organizationId: input.organizationId, tags: { hasSome: scopeTags } }, select: { id: true, tags: true }, take: 1000 });
    const watchedIds = environments.map((e) => e.id);
    const minT = new Date(Math.min(...changes.map((c) => c.occurredAt.getTime())) - (EXPLAIN_AFTER_MINUTES + 120) * 60_000);
    const maxT = new Date(Math.max(...changes.map((c) => c.occurredAt.getTime())) + EXPLAIN_BEFORE_MINUTES * 60_000);
    const [executions, governed] = await Promise.all([
      prisma.deploymentExecution.findMany({ where: { organizationId: input.organizationId, environmentId: { in: watchedIds }, createdAt: { gte: minT, lte: maxT } }, select: { id: true, environmentId: true, createdAt: true, completedAt: true }, take: 5000 }),
      prisma.governedChange.findMany({ where: { organizationId: input.organizationId, environmentId: { in: watchedIds }, appliedAt: { gte: minT, lte: maxT } }, select: { id: true, environmentId: true, appliedAt: true, outcomeAt: true, executorIdentity: true }, take: 5000 }),
    ]);
    for (const event of changes) {
      const environmentId = environmentForScope(environments, event.scope);
      if (!environmentId) { summary.unwatched += 1; continue; }
      const env = environments.find((e) => e.id === environmentId)!;
      const deployerNames = env.tags.filter((t) => t.startsWith("deployer:")).map((t) => t.slice(9));
      const activity: V19Activity[] = [
        ...executions.filter((x) => x.environmentId === environmentId).map((x) => ({ kind: "deployment" as const, id: x.id, startedAt: x.createdAt, endedAt: x.completedAt ?? null })),
        ...governed.filter((g) => g.environmentId === environmentId && g.appliedAt).map((g) => ({ kind: "governed_change" as const, id: g.id, startedAt: g.appliedAt!, endedAt: g.outcomeAt ?? null, executorIdentity: g.executorIdentity })),
      ];
      const explanation = explainEvent({ event, deployerNames, activity });
      const existing = await prisma.observedChange.findUnique({ where: { organizationId_provider_eventId: { organizationId: input.organizationId, provider: event.provider, eventId: event.eventId } }, select: { id: true } });
      if (existing) { summary.duplicates += 1; continue; }
      // A concurrent re-delivery of the same record loses the unique-key race: count it as a duplicate.
      const row = await prisma.observedChange.create({ data: { organizationId: input.organizationId, provider: event.provider, eventId: event.eventId, environmentId, actor: event.actor.slice(0, 500), action: event.action.slice(0, 300), resource: event.resource.slice(0, 1000), occurredAt: event.occurredAt, explained: explanation.explained, explainedBy: explanation.explained ? explanation.by : null, explainedById: explanation.explained ? explanation.id : null, reason: explanation.reason } }).catch((e: unknown) => { if ((e as { code?: string } | null)?.code === "P2002") return null; throw e; });
      if (!row) { summary.duplicates += 1; continue; }
      if (explanation.explained) { summary.explained += 1; continue; }
      summary.unexplained += 1; summary.unexplainedIds.push(row.id);
      try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: "change.bypass_detected", subjectKind: "environment", subjectId: environmentId, outcome: "rejected", summary: `Unexplained production change: ${event.actor} ran ${event.action} on ${event.resource}. ${explanation.reason}`, actorUserId: null, detailJson: { observedChangeId: row.id, provider: event.provider, eventId: event.eventId } }); } catch { /* best-effort */ }
      try { await dispatchWebhookEvent({ organizationId: input.organizationId, eventKind: "change.bypass_detected", data: { observedChangeId: row.id, environmentId, provider: event.provider, actor: event.actor, action: event.action, resource: event.resource, occurredAt: event.occurredAt.toISOString(), reason: explanation.reason }, fireImmediately: true }); } catch { /* best-effort */ }
    }
    return { ok: true, summary };
  } catch {
    return { ok: false, error: "changes_unavailable" };
  }
}
