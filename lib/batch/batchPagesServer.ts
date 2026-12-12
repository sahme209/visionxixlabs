import "server-only";
/**
 * V19 Batch pages On-call: run from the On-call cron just before it pages, so a failed or late batch run opens its
 * incident and is paged in the same minute. Kill switch `V19_BATCH_PAGES=off`. Each workspace is isolated and visited in random order; a 20 s
 * budget defers the rest to the next minute. Nothing here changes a batch run.
 */
import { prisma } from "@/lib/db";
import { shuffleInPlace } from "@/lib/cron/fairOrder";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { BATCH_INCIDENT_PREFIX, BATCH_PAGE_WINDOW_MS, BATCH_REPORTER, planBatchPages, type BatchPageRun } from "./batchPages";

const BUDGET_MS = 20_000;

export interface BatchPagesResult { workspaces: number; opened: number; refreshed: number; resolved: number; failed: number; deferred: number }

export function batchPagesEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.V19_BATCH_PAGES !== "off";
}

const audit = (organizationId: string, kind: string, subjectId: string, summary: string) =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "deployment_incident", subjectId, summary, actorUserId: null }).catch(() => undefined);

type RunRow = { id: string; organizationId: string; flowId: string; trigger: string; status: string; logicalDate: Date; createdAt: Date; finishedAt: Date | null; slaMissed: boolean; slaAlertedAt: Date | null; slaDueAt: Date | null };
const runSelect = { id: true, organizationId: true, flowId: true, trigger: true, status: true, logicalDate: true, createdAt: true, finishedAt: true, slaMissed: true, slaAlertedAt: true, slaDueAt: true } as const;

export async function syncBatchPages(now: Date = new Date()): Promise<BatchPagesResult> {
  const result: BatchPagesResult = { workspaces: 0, opened: 0, refreshed: 0, resolved: 0, failed: 0, deferred: 0 };
  if (!batchPagesEnabled()) return result;
  const started = Date.now();
  const since = new Date(now.getTime() - BATCH_PAGE_WINDOW_MS);
  // Recently failed or late runs, and every open batch incident, across workspaces.
  const [recent, openIncidents] = await Promise.all([
    prisma.batchRun.findMany({ where: { trigger: { not: "backfill" }, OR: [{ status: "failed", finishedAt: { gte: since } }, { slaAlertedAt: { gte: since } }] }, orderBy: { createdAt: "asc" }, take: 200, select: runSelect }),
    prisma.deploymentIncident.findMany({ where: { status: { in: ["open", "mitigated"] }, id: { startsWith: BATCH_INCIDENT_PREFIX } }, select: { id: true, organizationId: true, releaseId: true }, take: 500 }),
  ]);
  // Shuffled, so a workspace late in the list isn't the one deferred every minute.
  const orgs = shuffleInPlace([...new Set([...recent.map((r) => r.organizationId), ...openIncidents.map((i) => i.organizationId)])]);
  for (const organizationId of orgs) {
    if (Date.now() - started > BUDGET_MS) { result.deferred++; continue; }
    try {
      const runs = recent.filter((r) => r.organizationId === organizationId);
      const open = openIncidents.filter((i) => i.organizationId === organizationId);
      const openRuns: RunRow[] = open.length ? await prisma.batchRun.findMany({ where: { organizationId, id: { in: open.map((i) => i.releaseId) } }, select: runSelect }) : [];
      const all = [...runs, ...openRuns];
      const flowIds = [...new Set(all.map((r) => r.flowId))];
      const earliest = all.reduce((t, r) => (r.createdAt < t ? r.createdAt : t), now);
      const [flows, later, failedTasks] = await Promise.all([
        prisma.batchFlow.findMany({ where: { organizationId, id: { in: flowIds } }, select: { id: true, name: true, environmentId: true } }),
        prisma.batchRun.findMany({ where: { organizationId, flowId: { in: flowIds }, status: "succeeded", createdAt: { gt: earliest } }, select: { flowId: true, status: true, logicalDate: true, createdAt: true }, take: 500 }),
        runs.length ? prisma.batchTaskRun.findMany({ where: { runId: { in: runs.map((r) => r.id) }, status: "failed" }, select: { runId: true, taskName: true } }) : Promise.resolve([]),
      ]);
      const envIds = [...new Set(flows.map((f) => f.environmentId).filter((v): v is string => !!v))];
      const envs = envIds.length ? await prisma.environment.findMany({ where: { organizationId, id: { in: envIds } }, select: { id: true, name: true, tier: true } }) : [];
      const flowOf = new Map(flows.map((f) => [f.id, f]));
      const envOf = new Map(envs.map((e) => [e.id, e]));
      const pageRuns: BatchPageRun[] = runs.map((r) => {
        const flow = flowOf.get(r.flowId);
        const env = flow?.environmentId ? envOf.get(flow.environmentId) : undefined;
        return { ...r, flowName: flow?.name ?? "a flow", failedTasks: failedTasks.filter((t) => t.runId === r.id).map((t) => t.taskName), environmentName: env?.name ?? null, environmentTier: env?.tier ?? null };
      });
      const runById = new Map(openRuns.map((r) => [r.id, r]));
      const plan = planBatchPages({ runs: pageRuns, later, open: open.map((i) => ({ id: i.id, run: runById.get(i.releaseId) ?? null })) });
      for (const p of plan.open) {
        const made = await prisma.deploymentIncident.createMany({
          data: [{ id: p.id, organizationId, releaseId: p.runId, severity: p.severity, status: "open", title: p.title, summary: p.summary, reportedByUserId: BATCH_REPORTER, reportedAt: now }],
          skipDuplicates: true,
        });
        if (made.count === 1) {
          result.opened++;
          await audit(organizationId, "batch.incident_opened", p.id, `${p.title}. V19 opened a ${p.severity} incident so whoever is on call is paged.`);
          continue;
        }
        // Already open: a run that ran late and then failed now says both. Never reopens one a person closed.
        const refreshed = await prisma.deploymentIncident.updateMany({ where: { id: p.id, organizationId, status: { in: ["open", "mitigated"] }, NOT: { title: p.title } }, data: { title: p.title, summary: p.summary, severity: p.severity } });
        if (refreshed.count === 1) result.refreshed++;
      }
      for (const id of plan.resolve) {
        const done = await prisma.deploymentIncident.updateMany({ where: { id, organizationId, status: { in: ["open", "mitigated"] } }, data: { status: "resolved", resolvedAt: now } });
        if (done.count !== 1) continue;
        result.resolved++;
        await audit(organizationId, "batch.incident_resolved", id, "A later run of the batch flow succeeded, so V19 resolved its incident and the page closes.");
      }
      result.workspaces++;
    } catch (e) {
      result.failed++;
      console.error(`[v19-batch-pages] workspace ${organizationId} skipped this minute:`, e);
    }
  }
  return result;
}
