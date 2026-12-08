import "server-only";
/**
 * Production guard round 4 storage: run from the Watch cron after the checks and the automatic error budgets. For each
 * environment with the guard on, open one incident per failing Watch service and per fast or slow error-budget burn,
 * and resolve the ones whose signal cleared. V19 On-call pages the incidents through the workspace's escalation policy
 * and closes the page when the incident resolves. Kill switch `V19_GUARD_PAGES=off`.
 *
 * The incidents never count twice in the guard's "never deploy into a fire" rule: guardServer leaves them out, since
 * the signal itself is already counted. Every environment is isolated; a 45 s budget defers the rest to the next run.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { readErrorBudget } from "@/lib/slo/sloSampleStore";
import { readWatchSignals } from "@/lib/watch/watchStore";
import { guardPolicyFor } from "./guardKernel";
import { GUARD_INCIDENT_PREFIX, guardIncidentId, guardIncidentIsFor, planGuardPages, type GuardPageFacts, type PageNoise } from "./guardPages";

const BUDGET_MS = 45_000;
/** A person's decision to close a still-firing signal holds this long before V19 opens it again. */
const PERSON_CLOSED_HOLD_MS = 6 * 3_600_000;
/** Shown as the reporter: no person reported these. */
export const GUARD_REPORTER = "v19_production_guard";

export interface GuardPagesResult { environments: number; opened: number; resolved: number; failed: number; deferred: number }

export function guardPagesEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.V19_GUARD_PAGES !== "off";
}

async function factsFor(env: { id: string; organizationId: string; slug: string; name: string; tags: string[] }, now: Date): Promise<GuardPageFacts> {
  const [signals, budget, last] = await Promise.all([
    readWatchSignals(env.organizationId, { environmentId: env.id }, now).catch(() => null),
    readErrorBudget(env.organizationId, env, now).catch(() => undefined),
    prisma.deploymentExecution.findFirst({ where: { organizationId: env.organizationId, environmentId: env.id, status: "completed", conclusion: "success" }, orderBy: { completedAt: "desc" }, select: { id: true } }).catch(() => null),
  ]);
  return {
    environmentId: env.id,
    environmentName: env.name,
    watch: signals ? signals.map((s) => ({ service: s.service, verdict: s.verdict, reasons: s.reasons ?? [], executionId: s.release?.executionId ?? null })) : null,
    burn: budget === undefined ? null : budget === null ? "none" : { fast: budget.evaluation.fastBurning, slow: budget.evaluation.slowBurning ?? [] },
    lastExecutionId: last?.id ?? null,
  };
}

const audit = (organizationId: string, kind: string, subjectId: string, summary: string) =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "deployment_incident", subjectId, summary, actorUserId: null }).catch(() => undefined);

export async function syncGuardPages(now: Date = new Date()): Promise<GuardPagesResult> {
  const started = Date.now();
  const result: GuardPagesResult = { environments: 0, opened: 0, resolved: 0, failed: 0, deferred: 0 };
  const envs = (await prisma.environment.findMany({ where: { tier: "prod", tags: { has: "guard:strict" } }, select: { id: true, organizationId: true, slug: true, name: true, tier: true, tags: true }, take: 500 }))
    .filter((e) => guardPolicyFor(e.tags, e.tier));
  for (const env of envs.sort(() => Math.random() - 0.5)) {
    if (Date.now() - started > BUDGET_MS) { result.deferred++; continue; }
    try {
      const [facts, open, closedByPerson] = await Promise.all([
        factsFor(env, now),
        prisma.deploymentIncident.findMany({ where: { organizationId: env.organizationId, status: { in: ["open", "mitigated"] }, id: { startsWith: GUARD_INCIDENT_PREFIX } }, select: { id: true }, take: 500 }),
        prisma.deploymentIncident.findMany({ where: { organizationId: env.organizationId, status: { in: ["resolved", "wont_fix"] }, resolvedByUserId: { not: null }, resolvedAt: { gte: new Date(now.getTime() - PERSON_CLOSED_HOLD_MS) }, id: { startsWith: GUARD_INCIDENT_PREFIX } }, select: { id: true }, take: 500 }),
      ]);
      const here = (rows: Array<{ id: string }>) => rows.map((i) => i.id).filter((id) => guardIncidentIsFor(id, env.id));
      const plan = planGuardPages(facts, here(open), here(closedByPerson));
      for (const s of plan.open) {
        const id = guardIncidentId(s.key, now);
        const made = await prisma.deploymentIncident.createMany({
          data: [{ id, organizationId: env.organizationId, releaseId: s.executionId ?? env.id, severity: s.severity, status: "open", title: s.title, summary: s.summary, reportedByUserId: GUARD_REPORTER, reportedAt: now }],
          skipDuplicates: true,
        });
        if (made.count !== 1) continue;
        result.opened++;
        await audit(env.organizationId, "guard.incident_opened", id, `${s.title}. V19 opened a ${s.severity} incident so whoever is on call is paged.`);
      }
      for (const id of plan.resolve) {
        const done = await prisma.deploymentIncident.updateMany({ where: { id, organizationId: env.organizationId, status: { in: ["open", "mitigated"] } }, data: { status: "resolved", resolvedAt: now } });
        if (done.count !== 1) continue;
        result.resolved++;
        await audit(env.organizationId, "guard.incident_resolved", id, `The signal on ${env.slug} cleared, so V19 resolved its incident and the page closes.`);
      }
      result.environments++;
    } catch {
      result.failed++;
    }
  }
  return result;
}

/** How the guard's pages in the last `days` days were handled. */
export async function guardPageNoise(organizationId: string, now = new Date(), days = 30): Promise<PageNoise | null> {
  try {
    const pages = await prisma.onCallPage.findMany({ where: { organizationId, incidentId: { startsWith: GUARD_INCIDENT_PREFIX }, triggeredAt: { gte: new Date(now.getTime() - days * 86_400_000) } }, select: { status: true, acknowledgedAt: true }, take: 2000 });
    return {
      pages: pages.length,
      acknowledged: pages.filter((p) => p.acknowledgedAt).length,
      closedUnanswered: pages.filter((p) => !p.acknowledgedAt && p.status === "resolved").length,
      open: pages.filter((p) => !p.acknowledgedAt && p.status !== "resolved").length,
    };
  } catch {
    return null;
  }
}
