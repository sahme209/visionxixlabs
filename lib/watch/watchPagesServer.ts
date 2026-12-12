import "server-only";
/**
 * V19 Watch pages On-call: run by the Watch cron after it acts, so a failing release Watch notified about or rolled
 * back opens its incident and On-call pages it on its next minute. Kill switch `V19_WATCH_PAGES=off`. Workspaces in
 * random order with a 15 s budget. Nothing here changes a Watch service or a release.
 */
import { prisma } from "@/lib/db";
import { shuffleInPlace } from "@/lib/cron/fairOrder";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { serviceHealth } from "./watchStore";
import { planWatchPages, WATCH_INCIDENT_PREFIX, WATCH_PAGE_WINDOW_MS, WATCH_REPORTER, type WatchPageAction } from "./watchPages";

const BUDGET_MS = 15_000;

export interface WatchPagesResult { workspaces: number; opened: number; resolved: number; failed: number; deferred: number }

export function watchPagesEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.V19_WATCH_PAGES !== "off";
}

const audit = (organizationId: string, kind: string, subjectId: string, summary: string) =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "deployment_incident", subjectId, summary, actorUserId: null }).catch(() => undefined);

const serviceSelect = { id: true, organizationId: true, name: true, environmentId: true, repositoryFullName: true, hostingAppId: true, rollbackMode: true, windowMinutes: true, rollbackUserId: true } as const;

export async function syncWatchPages(now: Date = new Date()): Promise<WatchPagesResult> {
  const result: WatchPagesResult = { workspaces: 0, opened: 0, resolved: 0, failed: 0, deferred: 0 };
  if (!watchPagesEnabled()) return result;
  const started = Date.now();
  const since = new Date(now.getTime() - WATCH_PAGE_WINDOW_MS);
  const [triggers, openIncidents] = await Promise.all([
    prisma.watchTrigger.findMany({ where: { createdAt: { gte: since }, action: { not: "manual_rollback" } }, orderBy: { createdAt: "asc" }, take: 200, select: { id: true, organizationId: true, serviceId: true, action: true, outcome: true, reasons: true } }),
    prisma.deploymentIncident.findMany({ where: { status: { in: ["open", "mitigated"] }, id: { startsWith: WATCH_INCIDENT_PREFIX } }, select: { id: true, organizationId: true, releaseId: true }, take: 500 }),
  ]);
  const orgs = shuffleInPlace([...new Set([...triggers.map((t) => t.organizationId), ...openIncidents.map((i) => i.organizationId)])]);
  for (const organizationId of orgs) {
    if (Date.now() - started > BUDGET_MS) { result.deferred++; continue; }
    try {
      const mine = triggers.filter((t) => t.organizationId === organizationId);
      const open = openIncidents.filter((i) => i.organizationId === organizationId);
      // releaseId of a wtinc_ incident holds the Watch action (trigger) id.
      const openTriggers = open.length ? await prisma.watchTrigger.findMany({ where: { organizationId, id: { in: open.map((i) => i.releaseId) } }, select: { id: true, serviceId: true } }) : [];
      const serviceIds = [...new Set([...mine.map((t) => t.serviceId), ...openTriggers.map((t) => t.serviceId)])];
      const services = serviceIds.length ? await prisma.watchService.findMany({ where: { organizationId, id: { in: serviceIds } }, select: serviceSelect }) : [];
      const envIds = [...new Set(services.map((s) => s.environmentId))];
      const envs = envIds.length ? await prisma.environment.findMany({ where: { organizationId, id: { in: envIds } }, select: { id: true, name: true, tier: true, tags: true } }) : [];
      const serviceOf = new Map(services.map((s) => [s.id, s]));
      const envOf = new Map(envs.map((e) => [e.id, e]));
      const actions: WatchPageAction[] = mine.flatMap((t) => {
        const s = serviceOf.get(t.serviceId);
        if (!s) return [];
        const env = envOf.get(s.environmentId);
        return [{ triggerId: t.id, action: t.action, outcome: t.outcome, reasons: Array.isArray(t.reasons) ? (t.reasons as unknown[]).map(String) : [], serviceName: s.name, repositoryFullName: s.repositoryFullName, environmentName: env?.name ?? null, environmentTier: env?.tier ? String(env.tier) : null, environmentTags: env?.tags ?? [] }];
      });
      const serviceOfTrigger = new Map(openTriggers.map((t) => [t.id, serviceOf.get(t.serviceId)]));
      const openWithVerdict = await Promise.all(open.map(async (i) => {
        const s = serviceOfTrigger.get(i.releaseId);
        const verdict = s ? await serviceHealth(s, now).then((h) => h.health.verdict, () => null) : null;
        return { id: i.id, verdict };
      }));
      const plan = planWatchPages({ actions, open: openWithVerdict });
      for (const p of plan.open) {
        const made = await prisma.deploymentIncident.createMany({
          data: [{ id: p.id, organizationId, releaseId: p.triggerId, severity: p.severity, status: "open", title: p.title, summary: p.summary, reportedByUserId: WATCH_REPORTER, reportedAt: now }],
          skipDuplicates: true,
        });
        if (made.count !== 1) continue;
        result.opened++;
        await audit(organizationId, "watch.incident_opened", p.id, `${p.title}. V19 opened a ${p.severity} incident so whoever is on call is paged.`);
      }
      for (const id of plan.resolve) {
        const done = await prisma.deploymentIncident.updateMany({ where: { id, organizationId, status: { in: ["open", "mitigated"] } }, data: { status: "resolved", resolvedAt: now } });
        if (done.count !== 1) continue;
        result.resolved++;
        await audit(organizationId, "watch.incident_resolved", id, "The service reads healthy in V19 Watch again, so V19 resolved its incident and the page closes.");
      }
      result.workspaces++;
    } catch (e) {
      result.failed++;
      console.error(`[v19-watch-pages] workspace ${organizationId} skipped this run:`, e);
    }
  }
  return result;
}
