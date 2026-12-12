import "server-only";
/**
 * Production guard storage: reads the facts the pure kernel (guardKernel.ts) judges, and turns the guard on or off
 * on an environment. Every read that fails becomes a null fact, which the kernel reports as "unknown" and the deploy
 * gate treats as a refusal. Changing the guard is audited (`guard.switched_on`, `guard.switched_off`,
 * `guard.soak_changed`, `guard.coverage_hold_on|off`); switching it, or the coverage hold, off is a security alert.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { readErrorBudget } from "@/lib/slo/sloSampleStore";
import { sloPolicyFor } from "@/lib/slo/errorBudgetPolicy";
import { readWatchSignals } from "@/lib/watch/watchStore";
import { readCoverage } from "@/lib/onCall/onCallHttp";
import { GUARD_INCIDENT_PREFIX } from "./guardPages";
import { evaluateGuard, guardPolicyFor, soakValid, withDefaultSlo, withGuardTags, guardPreviewLine, guardPreviewVerdict, DEFAULT_SOAK_MINUTES, type GuardPreviewChange, type GuardFacts, type GuardPolicy, type GuardReport, type WatchVerdictLike } from "./guardKernel";

const SERIOUS = ["high", "critical"];

type Env = { id: string; organizationId: string; slug: string; name: string; tier: string; tags: string[] };

async function settle<T>(p: () => Promise<T>): Promise<T | null> {
  try { return await p(); } catch { return null; }
}

/** Watch services on the environment with their enabled checks and live verdict. */
async function watchFacts(organizationId: string, environmentId: string, now: Date): Promise<GuardFacts["watch"]> {
  return settle(async () => {
    const [services, signals] = await Promise.all([
      prisma.watchService.findMany({ where: { organizationId, environmentId }, select: { id: true, name: true, repositoryFullName: true, rollbackMode: true, hostingAppId: true }, take: 50 }),
      readWatchSignals(organizationId, { environmentId }, now),
    ]);
    if (!services.length) return [];
    const ids = services.map((s) => s.id);
    const [checks, metricChecks] = await Promise.all([
      prisma.watchCheck.groupBy({ by: ["serviceId"], where: { organizationId, serviceId: { in: ids }, enabled: true }, _count: { _all: true } }),
      metricCheckCounts(organizationId, ids),
    ]);
    return services.map((s) => ({
      service: s.name, repositoryFullName: s.repositoryFullName, rollbackMode: s.rollbackMode,
      enabledChecks: checks.find((c) => c.serviceId === s.id)?._count._all ?? 0,
      enabledMetricChecks: metricChecks.find((c) => c.serviceId === s.id)?._count._all ?? 0,
      hostingLinked: Boolean(s.hostingAppId),
      verdict: (signals.find((x) => x.serviceId === s.id)?.verdict ?? "unknown") as WatchVerdictLike,
    }));
  });
}

/**
 * Enabled metric and log checks per service. Before their table exists (migration not applied) there are none; any other
 * failure throws, so the whole Watch fact becomes unknown rather than undercounting.
 */
async function metricCheckCounts(organizationId: string, serviceIds: string[]): Promise<Array<{ serviceId: string; _count: { _all: number } }>> {
  try {
    const rows = await prisma.watchMetricCheck.findMany({ where: { organizationId, serviceId: { in: serviceIds }, enabled: true }, select: { serviceId: true }, take: 500 });
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.serviceId, (counts.get(r.serviceId) ?? 0) + 1);
    return [...counts].map(([serviceId, n]) => ({ serviceId, _count: { _all: n } }));
  } catch (err) {
    if ((err as { code?: string } | null)?.code === "P2021") return [];
    throw err;
  }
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

/** The On-call forecast's nobody/no_policy stretches, for the coverage hold. Null when it couldn't be worked out. */
async function coverageFacts(organizationId: string, now: Date): Promise<GuardFacts["coverageGaps"]> {
  const report = await readCoverage(organizationId, now).catch(() => null);
  if (!report) return null;
  const gaps = report.bySeverity.flatMap((s) => s.gaps).filter((g) => g.kind === "nobody" || g.kind === "no_policy");
  // A stretch without readable times can't be judged: say so rather than call the next day clear.
  if (gaps.some((g) => !g.from || !g.until)) return null;
  return gaps.map((g) => ({ kind: g.kind as "nobody" | "no_policy", from: new Date(g.from!), until: new Date(g.until!) }));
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
  return reportFor(env, policy, deploy, now);
}

async function reportFor(env: Env, policy: GuardPolicy, deploy: { repositoryFullName: string; commitSha: string } | null, now: Date): Promise<GuardReport> {
  const [watch, burn, incidents, staffedRotations, proof, coverageGaps] = await Promise.all([
    watchFacts(env.organizationId, env.id, now),
    burnFacts(env.organizationId, env, now),
    incidentFacts(env.organizationId, env.id),
    onCallFacts(env.organizationId),
    deploy ? proofFacts(env.organizationId, deploy.repositoryFullName, deploy.commitSha, now) : Promise.resolve(undefined),
    policy.coverageHold ? coverageFacts(env.organizationId, now) : Promise.resolve(undefined),
  ]);
  return evaluateGuard({ now, soakMinutes: policy.soakMinutes, repositoryFullName: deploy?.repositoryFullName ?? null, watch, proof, burn, incidents, staffedRotations, coverageGaps });
}

/** What a change an admin can make would do to deploys right now (see `guardPreviewLine`). */
export interface GuardPreview { change: GuardPreviewChange; verdict: GuardReport["verdict"]; line: string }

export interface GuardEnvironmentRow { environmentId: string; slug: string; name: string; on: boolean; soakMinutes: number; coverageHold: boolean; sloTarget: number | null; report: GuardReport | null; preview?: GuardPreview | null }

/**
 * Every production environment with its guard state and, where it is on, the environment-wide report.
 * With `preview` (cockpit only), each environment also says what the next change would do to deploys now: switching
 * the guard on (default soak) where it is off, or waiting for On-call gaps where it is on without that. Null when the
 * preview couldn't be built; nothing is changed by reading it.
 */
export async function guardOverview(organizationId: string, now = new Date(), opts: { preview?: boolean } = {}): Promise<GuardEnvironmentRow[]> {
  const envs = await prisma.environment.findMany({ where: { organizationId, tier: "prod" }, orderBy: [{ displayOrder: "asc" }, { slug: "asc" }], take: 50, select: { id: true, organizationId: true, slug: true, name: true, tier: true, tags: true } });
  return Promise.all(envs.map(async (e) => {
    const policy = guardPolicyFor(e.tags, e.tier);
    const row: GuardEnvironmentRow = { environmentId: e.id, slug: e.slug, name: e.name, on: !!policy, soakMinutes: policy?.soakMinutes ?? 30, coverageHold: policy?.coverageHold ?? false, sloTarget: sloPolicyFor(e.tags)?.target ?? null, report: policy ? await guardReport(e, null, now) : null };
    if (opts.preview) row.preview = await previewFor(e, policy, now);
    return row;
  }));
}

async function previewFor(env: Env, policy: GuardPolicy | null, now: Date): Promise<GuardPreview | null> {
  if (policy?.coverageHold) return null;
  const change: GuardPreviewChange = policy ? "coverage_hold" : "switch_on";
  const report = await settle(() => reportFor(env, policy ? { ...policy, coverageHold: true } : { soakMinutes: DEFAULT_SOAK_MINUTES, coverageHold: false }, null, now));
  if (!report) return null;
  const verdict = guardPreviewVerdict(report, change);
  return { change, verdict, line: guardPreviewLine(report, change) };
}

export type GuardSettingError = "not_found" | "not_production" | "soak_invalid" | "coverage_hold_invalid";

/**
 * Turn the guard on (with a soak time and, optionally, the coverage hold) or off for one production environment.
 * Audited; switching the guard off, or the coverage hold off, is a security alert.
 */
export async function setGuard(ctx: { organizationId: string; userId: string }, environmentId: string, setting: { on: boolean; soakMinutes?: unknown; coverageHold?: unknown }): Promise<{ ok: true } | { ok: false; error: GuardSettingError }> {
  const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, slug: true, tier: true, tags: true } });
  if (!env) return { ok: false, error: "not_found" };
  if (env.tier !== "prod") return { ok: false, error: "not_production" };
  const before = guardPolicyFor(env.tags, env.tier);
  let tags: string[];
  let sloAdded = false;
  if (setting.on) {
    const soak = setting.soakMinutes ?? before?.soakMinutes ?? 30;
    if (!soakValid(soak)) return { ok: false, error: "soak_invalid" };
    if (setting.coverageHold !== undefined && typeof setting.coverageHold !== "boolean") return { ok: false, error: "coverage_hold_invalid" };
    tags = withGuardTags(env.tags, { on: true, soakMinutes: soak, coverageHold: setting.coverageHold as boolean | undefined });
    // A guard without an error budget can't see a slow burn: switching on gives the environment a 99.9% target
    // (fed automatically from V19 Watch) unless it already has one.
    if (!before) ({ tags, added: sloAdded } = withDefaultSlo(tags));
  } else {
    tags = withGuardTags(env.tags, { on: false });
  }
  const after = guardPolicyFor(tags, env.tier);
  if (JSON.stringify(tags) === JSON.stringify(env.tags)) return { ok: true };
  await prisma.environment.update({ where: { id: env.id }, data: { tags } });
  const events: Array<{ kind: string; summary: string }> = [];
  if (!before && after) events.push({ kind: "guard.switched_on", summary: `Production guard switched on for ${env.slug} (soak ${after.soakMinutes} minutes${after.coverageHold ? ", holding deploys while On-call has a gap in the next day" : ""}${sloAdded ? ", error budget target 99.9% added" : ""})` });
  else if (before && !after) events.push({ kind: "guard.switched_off", summary: `Production guard switched off for ${env.slug}` });
  else if (before && after) {
    if (before.soakMinutes !== after.soakMinutes) events.push({ kind: "guard.soak_changed", summary: `Production guard soak for ${env.slug} changed from ${before.soakMinutes} to ${after.soakMinutes} minutes` });
    if (!before.coverageHold && after.coverageHold) events.push({ kind: "guard.coverage_hold_on", summary: `Production guard for ${env.slug} now holds deploys while a critical or high page would reach nobody in the next day` });
    if (before.coverageHold && !after.coverageHold) events.push({ kind: "guard.coverage_hold_off", summary: `Production guard for ${env.slug} no longer holds deploys for On-call gaps ahead` });
  }
  for (const e of events) {
    try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind: e.kind, subjectKind: "environment", subjectId: env.id, summary: e.summary, actorUserId: ctx.userId, detailJson: { before: before ?? null, after: after ?? null, sloAdded } }); } catch { /* best-effort */ }
  }
  return { ok: true };
}
