import "server-only";
/**
 * Scheduler watch sweep (every 5 minutes, `/api/cron/batch-scheduler-watch`): reads each connected batch scheduler
 * whose connection has "Page On-call when a job fails" on, opens an incident for a job whose latest run failed and
 * resolves it when the latest run succeeds. V19 On-call (every minute) then pages by the workspace's policy.
 * Kill switch `V19_SCHEDULER_WATCH=off`. Connections are visited in random order under a 45 s budget; the rest wait
 * for the next sweep. A scheduler that can't be read opens and resolves nothing. Read-only towards the scheduler.
 */
import { prisma } from "@/lib/db";
import { shuffleInPlace } from "@/lib/cron/fairOrder";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { BATCH_DESCRIPTORS, BATCH_PROVIDERS, isBatchProvider } from "./batchProviders";
import { loadBatchScheduler } from "./batchConnection";
import { SCHEDULER_INCIDENT_PREFIX, SCHEDULER_REPORTER, planSchedulerPages } from "./schedulerWatch";

const BUDGET_MS = 45_000;
/** Scheduler failures page at medium: V19 can't tell which environment an outside job belongs to. */
const SEVERITY = "medium";

export interface SchedulerWatchResult { connections: number; opened: number; resolved: number; held: number; unreadable: number; deferred: number }

export function schedulerWatchEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.V19_SCHEDULER_WATCH !== "off";
}

const audit = (organizationId: string, kind: string, subjectId: string, summary: string) =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "deployment_incident", subjectId, summary, actorUserId: null }).catch(() => undefined);

export async function sweepSchedulerWatch(now: Date = new Date()): Promise<SchedulerWatchResult> {
  const result: SchedulerWatchResult = { connections: 0, opened: 0, resolved: 0, held: 0, unreadable: 0, deferred: 0 };
  if (!schedulerWatchEnabled()) return result;
  const started = Date.now();
  const rows = await prisma.tenantIntegrationConnection.findMany({
    where: { provider: { in: [...BATCH_PROVIDERS] }, status: "active", revokedAt: null, scopesJson: { path: ["pageOnFailure"], equals: true } },
    select: { organizationId: true, provider: true }, take: 500,
  });
  for (const row of shuffleInPlace(rows)) {
    const { organizationId, provider } = row;
    if (!isBatchProvider(provider)) continue;
    if (Date.now() - started > BUDGET_MS) { result.deferred++; continue; }
    try {
      const { scheduler, metadata } = await loadBatchScheduler(organizationId, provider);
      if (metadata.pageOnFailure !== true) continue;
      const jobs = await scheduler.listJobs();
      const open = await prisma.deploymentIncident.findMany({ where: { organizationId, status: { in: ["open", "mitigated"] }, id: { startsWith: SCHEDULER_INCIDENT_PREFIX } }, select: { id: true, releaseId: true }, take: 500 });
      const label = BATCH_DESCRIPTORS[provider].label;
      const plan = planSchedulerPages({ organizationId, provider, label, jobs, open, now });
      result.held += plan.held;
      for (const p of plan.open) {
        // skipDuplicates: a run a person already closed is never reopened.
        const made = await prisma.deploymentIncident.createMany({ data: [{ id: p.id, organizationId, releaseId: p.jobRef, severity: SEVERITY, status: "open", title: p.title, summary: p.summary, reportedByUserId: SCHEDULER_REPORTER, reportedAt: now }], skipDuplicates: true });
        if (made.count !== 1) continue;
        result.opened++;
        await audit(organizationId, "batch.scheduler_incident_opened", p.id, `${p.title}. V19 opened a ${SEVERITY} incident so whoever is on call is paged.`);
      }
      for (const id of plan.resolve) {
        const done = await prisma.deploymentIncident.updateMany({ where: { id, organizationId, status: { in: ["open", "mitigated"] } }, data: { status: "resolved", resolvedAt: now } });
        if (done.count !== 1) continue;
        result.resolved++;
        await audit(organizationId, "batch.scheduler_incident_resolved", id, `The job's latest run on ${label} succeeded, so V19 resolved its incident and the page closes.`);
      }
      result.connections++;
    } catch (e) {
      result.unreadable++;
      console.error(`[batch-scheduler-watch] ${provider} for workspace ${organizationId} skipped this sweep:`, e instanceof Error ? e.message.split(":")[0] : "error");
    }
  }
  return result;
}
