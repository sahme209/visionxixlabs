import "server-only";
/**
 * V19 Hosting pages On-call: run from the On-call cron just before it pages, so a firing Hosting alert opens its
 * incident and is paged in the same minute. Kill switch `V19_HOSTING_PAGES=off`. Each workspace is isolated and
 * visited in random order; a 15 s budget defers the rest to the next minute. Nothing here changes an alert.
 */
import { prisma } from "@/lib/db";
import { shuffleInPlace } from "@/lib/cron/fairOrder";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { HOSTING_INCIDENT_PREFIX, HOSTING_REPORTER, PAGING_ALERT_KINDS, planHostingPages, type HostingPageAlert } from "./hostingPages";

const BUDGET_MS = 15_000;

export interface HostingPagesResult { workspaces: number; opened: number; resolved: number; failed: number; deferred: number }

export function hostingPagesEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.V19_HOSTING_PAGES !== "off";
}

const audit = (organizationId: string, kind: string, subjectId: string, summary: string) =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "deployment_incident", subjectId, summary, actorUserId: null }).catch(() => undefined);

const alertSelect = { id: true, organizationId: true, appId: true, targetId: true, kind: true, state: true, summary: true, startedAt: true } as const;

export async function syncHostingPages(now: Date = new Date()): Promise<HostingPagesResult> {
  const result: HostingPagesResult = { workspaces: 0, opened: 0, resolved: 0, failed: 0, deferred: 0 };
  if (!hostingPagesEnabled()) return result;
  const started = Date.now();
  const [firing, openIncidents] = await Promise.all([
    prisma.hostingAlert.findMany({ where: { state: "firing", kind: { in: [...PAGING_ALERT_KINDS] } }, orderBy: { startedAt: "asc" }, take: 300, select: alertSelect }),
    prisma.deploymentIncident.findMany({ where: { status: { in: ["open", "mitigated"] }, id: { startsWith: HOSTING_INCIDENT_PREFIX } }, select: { id: true, organizationId: true, releaseId: true }, take: 500 }),
  ]);
  const orgs = shuffleInPlace([...new Set([...firing.map((a) => a.organizationId), ...openIncidents.map((i) => i.organizationId)])]);
  for (const organizationId of orgs) {
    if (Date.now() - started > BUDGET_MS) { result.deferred++; continue; }
    try {
      const alerts = firing.filter((a) => a.organizationId === organizationId);
      const open = openIncidents.filter((i) => i.organizationId === organizationId);
      const openAlerts = open.length ? await prisma.hostingAlert.findMany({ where: { organizationId, id: { in: open.map((i) => i.releaseId) } }, select: { id: true, state: true } }) : [];
      const appIds = [...new Set(alerts.map((a) => a.appId))];
      const targetIds = [...new Set(alerts.map((a) => a.targetId).filter((v): v is string => !!v))];
      const [apps, targets] = await Promise.all([
        appIds.length ? prisma.hostingApp.findMany({ where: { organizationId, id: { in: appIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
        targetIds.length ? prisma.hostingTarget.findMany({ where: { organizationId, id: { in: targetIds } }, select: { id: true, environmentId: true } }) : Promise.resolve([]),
      ]);
      const envIds = [...new Set(targets.map((t) => t.environmentId).filter((v): v is string => !!v))];
      const envs = envIds.length ? await prisma.environment.findMany({ where: { organizationId, id: { in: envIds } }, select: { id: true, name: true, tier: true } }) : [];
      const appOf = new Map(apps.map((a) => [a.id, a.name]));
      const envOfTarget = new Map(targets.map((t) => [t.id, envs.find((e) => e.id === t.environmentId)]));
      const pageAlerts: HostingPageAlert[] = alerts.map((a) => {
        const env = a.targetId ? envOfTarget.get(a.targetId) : undefined;
        return { id: a.id, appId: a.appId, appName: appOf.get(a.appId) ?? "A V19 Hosting app", kind: a.kind, state: a.state, summary: a.summary, startedAt: a.startedAt, environmentName: env?.name ?? null, environmentTier: env?.tier ? String(env.tier) : null };
      });
      const alertById = new Map(openAlerts.map((a) => [a.id, a]));
      const plan = planHostingPages({ firing: pageAlerts, open: open.map((i) => ({ id: i.id, alert: alertById.get(i.releaseId) ?? null })) });
      for (const p of plan.open) {
        const made = await prisma.deploymentIncident.createMany({
          data: [{ id: p.id, organizationId, releaseId: p.alertId, severity: p.severity, status: "open", title: p.title, summary: p.summary, reportedByUserId: HOSTING_REPORTER, reportedAt: now }],
          skipDuplicates: true,
        });
        if (made.count !== 1) continue;
        result.opened++;
        await audit(organizationId, "hosting.incident_opened", p.id, `${p.title}. V19 opened a ${p.severity} incident so whoever is on call is paged.`);
      }
      for (const id of plan.resolve) {
        const done = await prisma.deploymentIncident.updateMany({ where: { id, organizationId, status: { in: ["open", "mitigated"] } }, data: { status: "resolved", resolvedAt: now } });
        if (done.count !== 1) continue;
        result.resolved++;
        await audit(organizationId, "hosting.incident_resolved", id, "The V19 Hosting alert cleared, so V19 resolved its incident and the page closes.");
      }
      result.workspaces++;
    } catch (e) {
      result.failed++;
      console.error(`[v19-hosting-pages] workspace ${organizationId} skipped this minute:`, e);
    }
  }
  return result;
}
