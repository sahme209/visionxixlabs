import "server-only";
/**
 * V19 Hosting gradual rollouts, IO boundary: composes hostingCanary.ts (pure) with Prisma.
 * Steps move on, promotions and rollbacks happen here (when the agent asks what to run, or when a member acts);
 * the agent then routes traffic to match. Every change is audited; an automatic rollback also alerts.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { alertOnCanaryRollback, alertOnLiveDeploy } from "@/lib/hosting/hostingAlertsStore";
import { appendCanaryMinute, canaryDecision, canaryPercent, canaryStatsOf, canaryStepEndsAt, summarizeCanary, type VersionMinute } from "@/lib/hosting/hostingCanary";
import { isLiveCanary } from "@/lib/hosting/hostingKernel";
import type { SlotTraffic } from "@/lib/hosting/hostingOps";
import { canaryMetricRollbackReason } from "@/lib/watch/watchMetricsServer";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** The fields a canary decision needs; rows from readDesiredState carry them. */
export interface CanaryRow {
  id: string; slot: string; status: string; commitSha: string; organizationId: string; appId: string | null; environmentId: string | null; serverId?: string; branch?: string | null; executionId?: string | null;
  canaryState: string | null; canarySteps: number[]; canaryStep: number; canaryStepAt: Date | null; canaryStepMinutes: number | null; canaryAutoRollback: boolean; canaryStats: unknown;
}

async function audit(organizationId: string, appId: string | null, kind: string, summary: string, actorUserId: string | null, detailJson: Record<string, unknown>) {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "hosting_app", subjectId: appId ?? String(detailJson.slot ?? ""), summary, actorUserId, outcome: kind === "hosting.canary_rolled_back" ? "error" : "ok", detailJson }).catch(() => undefined);
}

async function labels(organizationId: string, appId: string | null, environmentId: string | null) {
  const [app, env] = await Promise.all([
    appId ? prisma.hostingApp.findFirst({ where: { id: appId, organizationId }, select: { name: true } }) : Promise.resolve(null),
    environmentId ? prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { name: true } }) : Promise.resolve(null),
  ]).catch(() => [null, null] as const);
  return { app: app?.name ?? "The app", env: env?.name ?? "its environment" };
}

/** Move a step on, promote, or roll back, only if the canary is still where we read it. */
async function move(row: CanaryRow, to: { step: number } | { promote: true } | { rollback: string }, actorUserId: string | null, now: Date): Promise<boolean> {
  const where = { id: row.id, organizationId: row.organizationId, status: "healthy", canaryState: "running", canaryStep: row.canaryStep };
  const data = "step" in to ? { canaryStep: to.step, canaryStepAt: now }
    : "promote" in to ? { canaryState: "promoted", canaryEndedAt: now, canaryEndedByUserId: actorUserId }
    : { canaryState: "rolled_back", status: "superseded", reason: actorUserId ? "Rolled back by a member during its gradual rollout." : `Rolled back automatically during its gradual rollout: ${to.rollback}.`, canaryEndedAt: now, canaryEndedByUserId: actorUserId };
  const moved = await prisma.hostingRollout.updateMany({ where, data }).catch(() => ({ count: 0 }));
  if (moved.count !== 1) return false;
  const { app, env } = await labels(row.organizationId, row.appId, row.environmentId);
  const commit = row.commitSha.slice(0, 7);
  const who = actorUserId ? "" : " (automatic)";
  const detail = { slot: row.slot, rolloutId: row.id, commitSha: row.commitSha, step: row.canaryStep, steps: row.canarySteps, summary: summarizeCanary(canaryStatsOf(row.canaryStats)) };
  if ("step" in to) await audit(row.organizationId, row.appId, "hosting.canary_advanced", `${app} in ${env}: commit ${commit} now serves ${canaryPercent(row.canarySteps, to.step)}% of traffic${who}`, actorUserId, { ...detail, toStep: to.step });
  else if ("promote" in to) {
    await audit(row.organizationId, row.appId, "hosting.canary_promoted", `${app} in ${env}: commit ${commit} now serves all traffic; the previous version stops${who}`, actorUserId, detail);
    if (row.serverId) await alertOnLiveDeploy(row.organizationId, row.serverId, row.slot, { id: row.id, commitSha: row.commitSha, branch: row.branch ?? null, executionId: row.executionId ?? null }, true, now);
  }
  else {
    await audit(row.organizationId, row.appId, "hosting.canary_rolled_back", actorUserId ? `${app} in ${env}: commit ${commit} was rolled back by hand during its gradual rollout. All traffic is back on the live version.` : `${app} in ${env}: V19 rolled commit ${commit} back during its gradual rollout because ${to.rollback}. All traffic is back on the live version.`, actorUserId, { ...detail, reason: to.rollback });
    if (!actorUserId && row.serverId) await alertOnCanaryRollback(row.organizationId, row.serverId, row.slot, row.commitSha, to.rollback, now, row.id);
  }
  return true;
}

/**
 * Called each time a server asks what to run: steps that ran their time move on, the last one promotes, and
 * a canary that is clearly worse than the live version, or whose V19 Watch metric check failed, is rolled back
 * (when automatic rollback is on; without it a failing metric holds the canary where it is).
 * Rows are updated in place so the answer to the server already reflects the change.
 */
export async function tendCanaries(rows: CanaryRow[], now = new Date()): Promise<void> {
  for (const row of rows) {
    if (!isLiveCanary(row)) continue;
    // A V19 Watch metric check of this canary that came out failing rolls it back too (when automatic rollback is on).
    const metricProblem = await canaryMetricRollbackReason(row.id);
    const decision = canaryDecision({ steps: row.canarySteps, step: row.canaryStep, stepAt: row.canaryStepAt, stepMinutes: row.canaryStepMinutes, autoRollback: row.canaryAutoRollback, stats: canaryStatsOf(row.canaryStats), metricProblem }, now);
    if (decision.action === "hold") continue;
    if (decision.action === "advance") {
      if (await move(row, { step: decision.step }, null, now)) { row.canaryStep = decision.step; row.canaryStepAt = now; }
    } else if (decision.action === "promote") {
      if (await move(row, { promote: true }, null, now)) row.canaryState = "promoted";
    } else if (await move(row, { rollback: decision.reason }, null, now)) { row.canaryState = "rolled_back"; row.status = "superseded"; }
  }
}

/** A newer deploy replaced a canary before it was promoted. */
export async function retireCanary(row: CanaryRow, now = new Date()): Promise<void> {
  const moved = await prisma.hostingRollout.updateMany({ where: { id: row.id, status: "healthy", canaryState: "running" }, data: { status: "superseded", canaryState: "rolled_back", canaryEndedAt: now, reason: "A newer deploy replaced it during its gradual rollout." } }).catch(() => ({ count: 0 }));
  if (moved.count !== 1) return;
  const { app, env } = await labels(row.organizationId, row.appId, row.environmentId);
  await audit(row.organizationId, row.appId, "hosting.canary_replaced", `${app} in ${env}: a newer deploy replaced commit ${row.commitSha.slice(0, 7)} during its gradual rollout`, null, { slot: row.slot, rolloutId: row.id });
}

/** A canary with no live version beside it already serves everything: record it as promoted. */
export async function promoteOrphan(row: CanaryRow, now = new Date()): Promise<void> {
  const moved = await prisma.hostingRollout.updateMany({ where: { id: row.id, status: "healthy", canaryState: "running" }, data: { canaryState: "promoted", canaryEndedAt: now } }).catch(() => ({ count: 0 }));
  if (moved.count === 1 && row.serverId) await alertOnLiveDeploy(row.organizationId, row.serverId, row.slot, { id: row.id, commitSha: row.commitSha, branch: row.branch ?? null, executionId: row.executionId ?? null }, false, now);
}

/**
 * The canary started serving (it passed its health check): the first step's clock starts now. With no live
 * version beside it, it is simply the new live version.
 */
export async function canaryWentLive(rolloutId: string, slot: string, serverId: string, now = new Date()): Promise<void> {
  const row = await prisma.hostingRollout.findFirst({ where: { id: rolloutId, serverId, status: "healthy", canaryState: "running" } });
  if (!row) return;
  const stable = await prisma.hostingRollout.findFirst({ where: { serverId, slot, kind: "release", status: "healthy", id: { not: row.id }, OR: [{ canaryState: null }, { canaryState: "promoted" }] }, select: { id: true } });
  if (!stable) { await promoteOrphan({ ...row, serverId }, now); return; }
  await prisma.hostingRollout.updateMany({ where: { id: row.id, canaryState: "running" }, data: { canaryStep: 0, canaryStepAt: now, canaryStats: { minutes: [] } } });
  const { app, env } = await labels(row.organizationId, row.appId, row.environmentId);
  await audit(row.organizationId, row.appId, "hosting.canary_started", `${app} in ${env}: commit ${row.commitSha.slice(0, 7)} passed its health check and serves ${canaryPercent(row.canarySteps, 0)}% of traffic beside the live version`, null, { slot, rolloutId: row.id, steps: row.canarySteps, stepMinutes: row.canaryStepMinutes, autoRollback: row.canaryAutoRollback });
}

/** Each minute, the agent splits a slot's traffic by version; keep it on the running canary. */
export async function recordCanaryTraffic(serverId: string, organizationId: string, traffic: SlotTraffic[], now = new Date()): Promise<void> {
  for (const t of traffic) {
    const canary = t.versions?.find((v) => v.role === "canary");
    const stable = t.versions?.find((v) => v.role === "stable");
    if (!canary || !stable) continue;
    const row = await prisma.hostingRollout.findFirst({ where: { id: canary.rolloutId, serverId, organizationId, slot: t.slot, status: "healthy", canaryState: "running" }, select: { id: true, canaryStats: true, canarySteps: true, canaryStep: true } });
    if (!row) continue;
    const minute = (v: VersionMinute) => ({ requests: v.requests, errors: v.errors, p95Ms: v.p95Ms, probeOk: v.probeOk });
    const stats = appendCanaryMinute(canaryStatsOf(row.canaryStats), { at: now.toISOString(), percent: canaryPercent(row.canarySteps, row.canaryStep), canary: minute(canary), stable: minute(stable) });
    await prisma.hostingRollout.updateMany({ where: { id: row.id, canaryState: "running" }, data: { canaryStats: stats as object } }).catch(() => undefined);
  }
}

/** What the cockpit shows for a rollout in (or after) a gradual rollout. */
export function canaryView(row: { canaryState: string | null; canarySteps: number[]; canaryStep: number; canaryStepAt: Date | null; canaryStepMinutes: number | null; canaryAutoRollback: boolean; canaryStats: unknown; canaryEndedAt: Date | null }, endedBy: string | null) {
  if (!row.canaryState) return null;
  const stats = canaryStatsOf(row.canaryStats);
  return {
    state: row.canaryState, steps: row.canarySteps, step: row.canaryStep, percent: canaryPercent(row.canarySteps, row.canaryStep), stepMinutes: row.canaryStepMinutes, autoRollback: row.canaryAutoRollback,
    stepStartedAt: row.canaryStepAt, stepEndsAt: canaryStepEndsAt({ stepAt: row.canaryStepAt, stepMinutes: row.canaryStepMinutes }), endedAt: row.canaryEndedAt, endedBy,
    summary: summarizeCanary(stats),
    minutes: stats.minutes.slice(-60).map((m) => ({ at: m.at, percent: m.percent, canaryRequests: m.canary.requests, canaryErrors: m.canary.errors, canaryP95Ms: m.canary.p95Ms, stableRequests: m.stable.requests, stableErrors: m.stable.errors, stableP95Ms: m.stable.p95Ms })),
  };
}

export type CanaryActionError = "rollout_not_found" | "canary_not_running" | "canary_last_step" | "canary_changed";

/** A member promotes, moves on, or rolls back a running canary. */
export async function canaryAction(ctx: { organizationId: string; userId: string }, appId: string, rolloutId: unknown, action: "promote" | "advance" | "rollback", now = new Date()): Promise<{ ok: true; state: string; percent: number } | { ok: false; error: CanaryActionError }> {
  if (!ID_RE.test(appId) || typeof rolloutId !== "string" || !ID_RE.test(rolloutId)) return { ok: false, error: "rollout_not_found" };
  const row = await prisma.hostingRollout.findFirst({ where: { id: rolloutId, appId, organizationId: ctx.organizationId, kind: "release" } });
  if (!row) return { ok: false, error: "rollout_not_found" };
  if (!isLiveCanary(row)) return { ok: false, error: "canary_not_running" };
  if (action === "advance" && row.canaryStep + 1 >= row.canarySteps.length) return { ok: false, error: "canary_last_step" };
  const to = action === "advance" ? { step: row.canaryStep + 1 } : action === "promote" ? { promote: true as const } : { rollback: "rolled back by a member" };
  if (!(await move({ ...row, serverId: row.serverId }, to, ctx.userId, now))) return { ok: false, error: "canary_changed" };
  return action === "advance" ? { ok: true, state: "running", percent: canaryPercent(row.canarySteps, row.canaryStep + 1) } : { ok: true, state: action === "promote" ? "promoted" : "rolled_back", percent: action === "promote" ? 100 : 0 };
}

const APP_REF_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TIERS = ["dev", "test", "qa", "uat", "stage", "preprod", "prod"];
const tierRank = (tier: string | undefined) => { const i = TIERS.indexOf(String(tier ?? "")); return i < 0 ? TIERS.length : i; };

/** For the API and CLI: each environment of an app (slug or id) with its gradual-rollout setting and running canary. */
export async function canaryStatus(organizationId: string, appRef: string, now = new Date()) {
  if (!APP_REF_RE.test(appRef)) return null;
  const app = await prisma.hostingApp.findFirst({ where: { organizationId, OR: [{ slug: appRef.toLowerCase() }, { id: appRef }] }, select: { id: true, name: true, slug: true } });
  if (!app) return null;
  const [targets, running] = await Promise.all([
    prisma.hostingTarget.findMany({ where: { organizationId, appId: app.id } }),
    prisma.hostingRollout.findMany({ where: { organizationId, appId: app.id, kind: "release", status: "healthy", canaryState: "running" }, orderBy: { createdAt: "desc" } }),
  ]);
  const envs = await prisma.environment.findMany({ where: { organizationId, id: { in: targets.map((t) => t.environmentId) } }, select: { id: true, name: true, slug: true, tier: true } });
  return {
    app: { id: app.id, name: app.name, slug: app.slug },
    environments: [...targets].sort((a, b) => tierRank(envs.find((e) => e.id === a.environmentId)?.tier) - tierRank(envs.find((e) => e.id === b.environmentId)?.tier)).map((t) => {
      const env = envs.find((e) => e.id === t.environmentId);
      const row = running.find((r) => r.targetId === t.id) ?? null;
      const view = row ? canaryView(row, null) : null;
      return {
        environment: { id: t.environmentId, name: env?.name ?? "Removed environment", slug: env?.slug ?? "" },
        gradualRollout: { steps: t.canarySteps, stepMinutes: t.canaryStepMinutes, autoRollback: t.canaryAutoRollback },
        canary: row && view ? { rolloutId: row.id, commitSha: row.commitSha, percent: view.percent, step: view.step, steps: view.steps, stepEndsAt: view.stepEndsAt, summary: view.summary, checkedAt: now } : null,
      };
    }),
  };
}

/** For the API and CLI: act on the running canary of an app's environment (slug or id). */
export async function canaryActionByEnvironment(ctx: { organizationId: string; userId: string }, appRef: string, environmentRef: unknown, action: unknown) {
  if (action !== "promote" && action !== "advance" && action !== "rollback") return { ok: false as const, error: "invalid_action" as const };
  if (!APP_REF_RE.test(appRef) || typeof environmentRef !== "string" || !APP_REF_RE.test(environmentRef)) return { ok: false as const, error: "rollout_not_found" as const };
  const app = await prisma.hostingApp.findFirst({ where: { organizationId: ctx.organizationId, OR: [{ slug: appRef.toLowerCase() }, { id: appRef }] }, select: { id: true } });
  if (!app) return { ok: false as const, error: "app_not_found" as const };
  const env = await prisma.environment.findFirst({ where: { organizationId: ctx.organizationId, OR: [{ slug: environmentRef.toLowerCase() }, { id: environmentRef }] }, select: { id: true } });
  const target = env ? await prisma.hostingTarget.findFirst({ where: { organizationId: ctx.organizationId, appId: app.id, environmentId: env.id }, select: { id: true } }) : null;
  if (!target) return { ok: false as const, error: "environment_not_found" as const };
  const row = await prisma.hostingRollout.findFirst({ where: { organizationId: ctx.organizationId, targetId: target.id, kind: "release", status: "healthy", canaryState: "running" }, orderBy: { createdAt: "desc" }, select: { id: true } });
  if (!row) return { ok: false as const, error: "canary_not_running" as const };
  const result = await canaryAction(ctx, app.id, row.id, action);
  return result.ok ? { ...result, rolloutId: row.id } : result;
}
