import "server-only";
/**
 * Production guard storage: reads the facts the pure kernel (guardKernel.ts) judges, and turns the guard on or off
 * on an environment. Every read that fails becomes a null fact, which the kernel reports as "unknown" and the deploy
 * gate treats as a refusal. Changing the guard is audited (`guard.switched_on`, `guard.switched_off`,
 * `guard.soak_changed`); switching it off is a security alert.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { readErrorBudget } from "@/lib/slo/sloSampleStore";
import { sloPolicyFor } from "@/lib/slo/errorBudgetPolicy";
import { readWatchSignals } from "@/lib/watch/watchStore";
import { GUARD_INCIDENT_PREFIX } from "./guardPages";
import { evaluateGuard, guardPolicyFor, soakValid, withDefaultSlo, withGuardTags, type GuardFacts, type GuardReport, type WatchVerdictLike } from "./guardKernel";

const SERIOUS = ["high", "critical"];

type Env = { id: string; organizationId: string; slug: string; name: string; tier: string; tags: string[] };

async function settle<T>(p: () => Promise<T>): Promise<T | null> {
  try { return await p(); } catch { return null; }
}

/** Watch services on the environment with their enabled checks and live verdict. */
async function watchFacts(organizationId: string, environmentId: string, now: Date): Promise<GuardFacts["watch"]> {
  return settle(async () => {
    const [services, signals] = await Promise.all([
      prisma.watchService.findMany({ where: { organizationId, environmentId }, select: { id: true, name: true, repositoryFullName: true, rollbackMode: true }, take: 50 }),
      readWatchSignals(organizationId, { environmentId }, now),
    ]);
    if (!services.length) return [];
    const checks = await prisma.watchCheck.groupBy({ by: ["serviceId"], where: { organizationId, serviceId: { in: services.map((s) => s.id) }, enabled: true }, _count: { _all: true } });
    return services.map((s) => ({
      service: s.name, repositoryFullName: s.repositoryFullName, rollbackMode: s.rollbackMode,
      enabledChecks: checks.find((c) => c.serviceId === s.id)?._count._all ?? 0,
      verdict: (signals.find((x) => x.serviceId === s.id)?.verdict ?? "unknown") as WatchVerdictLike,
    }));
  });
}

async function burnFacts(organizationId: string, env: Env, now: Date): Promise<GuardFacts["burn"]> {
  const budget = await readErrorBudget(organizationId, env, now).catch(() => undefined);
  if (budget === undefined) return null;
  if (budget === null) return "none";
  return { fast: budget.evaluation.fastBurning, slow: budget.evaluation.slowBurning ?? [] };
}

/**
 * Open high or critical incidents whose release (a Release or a deployment) belongs to this environment. Incidents the
 * guard opened itself (`grdinc_`) are left out: the Watch or burn signal behind them is already counted.
 */
async function incidentFacts(organizationId: string, environmentId: string): Promise<GuardFacts["incidents"]> {
  return settle(async () => {
    const open = await prisma.deploymentIncident.findMany({ where: { organizationId, status: "open", severity: { in: SERIOUS }, NOT: { id: { startsWith: GUARD_INCIDENT_PREFIX } } }, select: { title: true, severity: true, releaseId: true }, orderBy: { reportedAt: "desc" }, take: 200 });
    if (!open.length) return [];
    const ids = [...new Set(open.map((i) => i.releaseId))];
    const [releases, runs] = await Promise.all([
      prisma.release.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, targetEnvironmentId: true } }),
      prisma.deploymentExecution.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, environmentId: true } }),
    ]);
    const here = new Set([...releases.filter((r) => r.targetEnvironmentId === environmentId).map((r) => r.id), ...runs.filter((r) => r.environmentId === environmentId).map((r) => r.id)]);
    return open.filter((i) => here.has(i.releaseId)).map((i) => ({ title: i.title, severity: i.severity }));
  });
}

async function onCallFacts(organizationId: string): Promise<number | null> {
  return settle(async () => {
    const rows = await prisma.onCallSchedule.findMany({ where: { organizationId }, select: { participantUserIds: true }, take: 100 });
    return rows.filter((r) => r.participantUserIds.length > 0).length;
  });
}

/** Successful deployments of the commit (same repository) to environments below production, with Watch's verdict there. */
async function proofFacts(organizationId: string, repositoryFullName: string, commitSha: string, now: Date): Promise<GuardFacts["proof"]> {
  return settle(async () => {
    const runs = await prisma.deploymentExecution.findMany({
      where: { organizationId, repositoryFullName: { equals: repositoryFullName, mode: "insensitive" }, sourceCommitSha: commitSha.toLowerCase(), status: "completed", conclusion: "success", completedAt: { not: null, lte: now } },
      orderBy: { completedAt: "asc" }, take: 20, select: { environmentId: true, completedAt: true },
    });
    if (!runs.length) return [];
    const envs = await prisma.environment.findMany({ where: { organizationId, id: { in: [...new Set(runs.map((r) => r.environmentId))] } }, select: { id: true, name: true, tier: true } });
    const below = runs.filter((r) => { const e = envs.find((x) => x.id === r.environmentId); return e && e.tier !== "prod"; });
    if (!below.length) return [];
    const signals = await readWatchSignals(organizationId, { repositoryFullName }, now);
    return below.map((r) => {
      const sig = signals.find((s) => s.environmentId === r.environmentId && s.release?.commitSha?.toLowerCase() === commitSha.toLowerCase());
      return { environment: envs.find((e) => e.id === r.environmentId)!.name, completedAt: r.completedAt!, watchVerdict: (sig?.verdict ?? null) as WatchVerdictLike | null };
    });
  });
}

/** The guard report for a deploy of `repositoryFullName@commitSha`, or for the environment as a whole when no deploy is in hand. Null when the guard is off. */
export async function guardReport(env: Env, deploy: { repositoryFullName: string; commitSha: string } | null, now = new Date()): Promise<GuardReport | null> {
  const policy = guardPolicyFor(env.tags, env.tier);
  if (!policy) return null;
  const [watch, burn, incidents, staffedRotations, proof] = await Promise.all([
    watchFacts(env.organizationId, env.id, now),
    burnFacts(env.organizationId, env, now),
    incidentFacts(env.organizationId, env.id),
    onCallFacts(env.organizationId),
    deploy ? proofFacts(env.organizationId, deploy.repositoryFullName, deploy.commitSha, now) : Promise.resolve(undefined),
  ]);
  return evaluateGuard({ now, soakMinutes: policy.soakMinutes, repositoryFullName: deploy?.repositoryFullName ?? null, watch, proof, burn, incidents, staffedRotations });
}

export interface GuardEnvironmentRow { environmentId: string; slug: string; name: string; on: boolean; soakMinutes: number; sloTarget: number | null; report: GuardReport | null }

/** Every production environment with its guard state and, where it is on, the environment-wide report. */
export async function guardOverview(organizationId: string, now = new Date()): Promise<GuardEnvironmentRow[]> {
  const envs = await prisma.environment.findMany({ where: { organizationId, tier: "prod" }, orderBy: [{ displayOrder: "asc" }, { slug: "asc" }], take: 50, select: { id: true, organizationId: true, slug: true, name: true, tier: true, tags: true } });
  return Promise.all(envs.map(async (e) => {
    const policy = guardPolicyFor(e.tags, e.tier);
    return { environmentId: e.id, slug: e.slug, name: e.name, on: !!policy, soakMinutes: policy?.soakMinutes ?? 30, sloTarget: sloPolicyFor(e.tags)?.target ?? null, report: policy ? await guardReport(e, null, now) : null };
  }));
}

export type GuardSettingError = "not_found" | "not_production" | "soak_invalid";

/** Turn the guard on (with a soak time) or off for one production environment. Audited; switching off is a security alert. */
export async function setGuard(ctx: { organizationId: string; userId: string }, environmentId: string, setting: { on: boolean; soakMinutes?: unknown }): Promise<{ ok: true } | { ok: false; error: GuardSettingError }> {
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, slug: true, tier: true, tags: true } });
  if (!env) return { ok: false, error: "not_found" };
  if (env.tier !== "prod") return { ok: false, error: "not_production" };
  const before = guardPolicyFor(env.tags, env.tier);
  let tags: string[];
  let sloAdded = false;
  if (setting.on) {
    const soak = setting.soakMinutes ?? before?.soakMinutes ?? 30;
    if (!soakValid(soak)) return { ok: false, error: "soak_invalid" };
    tags = withGuardTags(env.tags, { on: true, soakMinutes: soak });
    // A guard without an error budget can't see a slow burn: switching on gives the environment a 99.9% target
    // (fed automatically from V19 Watch) unless it already has one.
    if (!before) ({ tags, added: sloAdded } = withDefaultSlo(tags));
  } else {
    tags = withGuardTags(env.tags, { on: false });
  }
  const after = guardPolicyFor(tags, env.tier);
  if (JSON.stringify(tags) === JSON.stringify(env.tags)) return { ok: true };
  await prisma.environment.update({ where: { id: env.id }, data: { tags } });
  const kind = !before && after ? "guard.switched_on" : before && !after ? "guard.switched_off" : "guard.soak_changed";
  const summary = kind === "guard.switched_on" ? `Production guard switched on for ${env.slug} (soak ${after!.soakMinutes} minutes${sloAdded ? ", error budget target 99.9% added" : ""})`
    : kind === "guard.switched_off" ? `Production guard switched off for ${env.slug}`
    : `Production guard soak for ${env.slug} changed from ${before!.soakMinutes} to ${after!.soakMinutes} minutes`;
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind, subjectKind: "environment", subjectId: env.id, summary, actorUserId: ctx.userId, detailJson: { before: before ?? null, after: after ?? null, sloAdded } }); } catch { /* best-effort */ }
  return { ok: true };
}
