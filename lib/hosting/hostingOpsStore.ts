import "server-only";
import { ONE_OFF_MAX_PENDING, oneOffLabel, oneOffName, validateOneOffCommand } from "@/lib/hosting/hostingOneOff";
/**
 * V19 Hosting operations for one app: traffic and uptime, runtime events, scaling, Git auto-deploy, deploy hooks,
 * scheduled jobs and app variables. Composes hostingOps.ts (pure) with Prisma; every change is audited.
 */
import type { FirewallRuleHits } from "@/lib/hosting/hostingFirewallRules";
import { randomBytes } from "node:crypto";
import { BUILD_SKIP_TEXT, NO_BUILD_FILTERS, buildFiltersOf, buildSkip, pushFiles, pushMessage } from "@/lib/hosting/hostingBuildFilters";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/prismaClient";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { hashToken } from "@/lib/hosting/hostingKernel";
import {
  bucketTraffic, describeCron, jobsOf, mergeTopPaths, nextCronRun, pushDecision, summarizeTraffic, validateJobs, validateScale, validateVariables, validBranch, variablesOf,
  type TopPath, type TrafficPoint,
} from "@/lib/hosting/hostingOps";
import { deployOutcome, governedAppDeploy } from "@/lib/hosting/appDeploy";
import { queueForChecks, startPushDeploy } from "@/lib/hosting/hostingCheckGateStore";
import { alertSettingsView, recentAlerts } from "@/lib/hosting/hostingAlertsStore";
import { missedJobs } from "@/lib/hosting/hostingAlerts";
import { routingView } from "@/lib/hosting/hostingRoutingStore";
import { logDrainView } from "@/lib/hosting/hostingLogDrainStore";
import { describeCanaryPolicy, validateCanaryPolicy } from "@/lib/hosting/hostingCanary";
import { diskOf } from "@/lib/hosting/hostingDisk";
import { workerOf } from "@/lib/hosting/hostingWorker";
import { autoscaleOf, describeAutoscale, validateAutoscale } from "@/lib/hosting/hostingAutoscale";
import { diskBackupsForApp } from "@/lib/hosting/hostingDiskBackupStore";

type Ctx = { organizationId: string; userId: string };
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const RANGES = { "1h": 3600_000, "24h": 86_400_000, "7d": 7 * 86_400_000 } as const;
export type Range = keyof typeof RANGES;

async function audit(ctx: { organizationId: string; userId: string | null }, kind: string, subjectId: string, summary: string, detailJson?: Record<string, unknown>) {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind, subjectKind: "hosting_app", subjectId, summary, actorUserId: ctx.userId, ...(detailJson ? { detailJson } : {}) }).catch(() => undefined);
}

async function ownedApp(organizationId: string, appId: string) {
  if (!ID_RE.test(appId)) return null;
  return prisma.hostingApp.findFirst({ where: { id: appId, organizationId } });
}
async function ownedTarget(organizationId: string, appId: string, targetId: unknown) {
  if (typeof targetId !== "string" || !ID_RE.test(targetId)) return null;
  return prisma.hostingTarget.findFirst({ where: { id: targetId, appId, organizationId } });
}
async function envName(organizationId: string, environmentId: string) {
  return (await prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { name: true } }))?.name ?? "an environment";
}

/** Everything the Observability, Scaling, Jobs and Automation tabs show for one app. */
export async function appOperations(organizationId: string, appId: string, range: Range = "24h", now = new Date()) {
  const app = await ownedApp(organizationId, appId);
  if (!app) return null;
  const from = new Date(now.getTime() - RANGES[range]);
  const targets = await prisma.hostingTarget.findMany({ where: { appId: app.id, organizationId } });
  const pairs = targets.map((t) => ({ serverId: t.serverId, slot: t.slot }));
  const userIds = [...new Set(targets.flatMap((t) => [t.autoDeployUserId, t.deployHookUserId]).filter((x): x is string => Boolean(x)))];
  const [samples, events, runs, environments, users, alerts] = await Promise.all([
    pairs.length ? prisma.hostingSlotSample.findMany({ where: { organizationId, OR: pairs, at: { gt: from } }, orderBy: { at: "asc" }, take: 20_000 }) : Promise.resolve([]),
    prisma.hostingEvent.findMany({ where: { organizationId, appId: app.id }, orderBy: { at: "desc" }, take: 50 }),
    prisma.hostingJobRun.findMany({ where: { organizationId, appId: app.id }, orderBy: { createdAt: "desc" }, take: 40 }),
    prisma.environment.findMany({ where: { organizationId, id: { in: targets.map((t) => t.environmentId) } }, select: { id: true, name: true, tier: true } }),
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }) : Promise.resolve([]),
    recentAlerts(organizationId, app.id).catch(() => []),
  ]);
  const envById = new Map(environments.map((e) => [e.id, e]));
  const userById = new Map(users.map((u) => [u.id, u.name || u.email]));
  const buckets = range === "1h" ? 60 : range === "24h" ? 96 : 84;
  const point = (s: (typeof samples)[number]): TrafficPoint & { topPaths: TopPath[] } => ({ at: s.at, requests: s.requests, status2xx: s.status2xx, status3xx: s.status3xx, status4xx: s.status4xx, status5xx: s.status5xx, p50Ms: s.p50Ms, p95Ms: s.p95Ms, bytesOut: s.bytesOut, probeOk: s.probeOk, probeMs: s.probeMs, topPaths: Array.isArray(s.topPaths) ? (s.topPaths as unknown as TopPath[]) : [] });
  const jobs = jobsOf(app.jobs);
  const jobTarget = targets.find((t) => t.runJobs) ?? null;
  // A scheduled run that did not start within 10 minutes of its time (same rule as the job_missed alert).
  const missed = new Map<string, Date>();
  if (jobTarget && jobs.length) {
    const starts = await prisma.hostingJobRun.groupBy({
      by: ["name"], where: { organizationId, appId: app.id, trigger: "schedule", startedAt: { gt: new Date(now.getTime() - 9 * 86_400_000) } }, _max: { startedAt: true },
    }).catch(() => null);
    if (starts) for (const m of missedJobs(jobs, new Map(starts.flatMap((g) => (g._max.startedAt ? [[g.name, g._max.startedAt] as [string, Date]] : []))), now, app.updatedAt)) missed.set(m.name, m.expectedAt);
  }
  const perEnvironment = targets.map((t) => {
    const series = samples.filter((s) => s.serverId === t.serverId && s.slot === t.slot).map(point);
    const env = envById.get(t.environmentId);
    return {
      targetId: t.id, environmentId: t.environmentId, environmentName: env?.name ?? "Removed environment", tier: env?.tier ?? "dev", slot: t.slot,
      scale: { instances: t.instances, cpuLimit: t.cpuLimit, memoryLimitMb: t.memoryLimitMb },
      autoscale: autoscaleOf(t.autoscale), autoscaledAt: t.autoscaledAt,
      autoDeploy: t.autoDeployBranch ? {
        branch: t.autoDeployBranch, actsAs: t.autoDeployUserId ? (userById.get(t.autoDeployUserId) ?? "a former member") : null, waitChecks: t.autoDeployWaitChecks,
        checks: t.autoDeployCheckState && t.autoDeployCheckNote ? { state: t.autoDeployCheckState, note: t.autoDeployCheckNote, at: t.autoDeployCheckAt, waitingSha: t.autoDeployPendingSha } : null,
      } : null,
      deployHook: t.deployHookHash ? { branch: t.deployHookBranch, actsAs: t.deployHookUserId ? (userById.get(t.deployHookUserId) ?? "a former member") : null } : null,
      runJobs: t.runJobs,
      gradualRollout: { steps: t.canarySteps, stepMinutes: t.canaryStepMinutes, autoRollback: t.canaryAutoRollback, describe: describeCanaryPolicy({ steps: t.canarySteps, stepMinutes: t.canaryStepMinutes, autoRollback: t.canaryAutoRollback }) },
      traffic: { summary: summarizeTraffic(series), points: bucketTraffic(series, from, now, buckets), topPaths: mergeTopPaths(series.map((s) => s.topPaths)), lastSampleAt: series.length ? series[series.length - 1].at : null },
    };
  });
  return {
    range, from, to: now, environments: perEnvironment,
    events: events.map((e) => ({ id: e.id, kind: e.kind, detail: e.detail, slot: e.slot, environmentName: envById.get(targets.find((t) => t.slot === e.slot)?.environmentId ?? "")?.name ?? null, at: e.at })),
    jobs: jobs.map((j) => ({ ...j, describe: describeCron(j.schedule), nextRunAt: jobTarget ? nextCronRun(j.schedule, now) : null, missedAt: missed.get(j.name) ?? null })),
    jobsRunIn: jobTarget ? (envById.get(jobTarget.environmentId)?.name ?? null) : null,
    jobRuns: runs.map((r) => ({ id: r.id, name: r.name, trigger: r.trigger, command: r.command ? oneOffLabel(r.command) : null, status: r.status, exitCode: r.exitCode, logTail: r.logTail, startedAt: r.startedAt, finishedAt: r.finishedAt, createdAt: r.createdAt })),
    variables: variablesOf(app.variables),
    alerts: {
      settings: await alertSettingsView(organizationId, app.id, app.alerts),
      recent: alerts.map((a) => ({ ...a, environmentName: envById.get(targets.find((t) => t.id === a.targetId || t.slot === a.slot)?.environmentId ?? "")?.name ?? null })),
    },
    routing: { ...routingView(app), domains: [...new Set(targets.flatMap((t) => t.domains))].sort(), firewallHits: await firewallHitsFor(organizationId, app.id, now) },
    logDrain: await logDrainView(organizationId, app.id, app.logDrain),
    diskBackups: await diskBackupsForApp(organizationId, app, targets).catch(() => null),
  };
}

export async function updateScale(ctx: Ctx, appId: string, targetId: unknown, raw: Record<string, unknown>) {
  const app = await ownedApp(ctx.organizationId, appId);
  const target = app ? await ownedTarget(ctx.organizationId, app.id, targetId) : null;
  if (!app || !target) return { ok: false as const, error: "target_not_found" };
  const parsed = validateScale(raw);
  if (!parsed.ok) return parsed;
  const v = parsed.value;
  // A persistent disk belongs to one copy at a time.
  if (v.instances > 1 && diskOf(app.routing)) return { ok: false as const, error: "disk_needs_one_copy" };
  // With autoscaling on, the copy count stays inside its range; V19 moves it from there.
  const auto = autoscaleOf(target.autoscale);
  if (auto) v.instances = Math.min(auto.max, Math.max(auto.min, v.instances));
  // Memory targets are a share of the memory limit, so the limit stays while one is set.
  if (auto?.memoryPercent != null && v.memoryLimitMb === null) return { ok: false as const, error: "autoscale_memory_needs_limit" };
  await prisma.hostingTarget.update({ where: { id: target.id }, data: v });
  const limits = [v.cpuLimit !== null ? `${v.cpuLimit} CPU` : null, v.memoryLimitMb !== null ? `${v.memoryLimitMb} MB memory` : null].filter(Boolean).join(", ") || "no limits";
  await audit(ctx, "hosting.app_scaled", app.id, `${app.name} in ${await envName(ctx.organizationId, target.environmentId)}: ${v.instances} ${v.instances === 1 ? "copy" : "copies"}, ${limits} per copy (was ${target.instances})`, { targetId: target.id, ...v, previousInstances: target.instances });
  return { ok: true as const };
}

/** Autoscaling for one environment: V19 moves the copy count between min and max from the server's own numbers. */
export async function setAutoscale(ctx: Ctx, appId: string, targetId: unknown, raw: Record<string, unknown>) {
  const app = await ownedApp(ctx.organizationId, appId);
  const target = app ? await ownedTarget(ctx.organizationId, app.id, targetId) : null;
  if (!app || !target) return { ok: false as const, error: "target_not_found" };
  const parsed = validateAutoscale(raw, { memoryLimitMb: target.memoryLimitMb, worker: Boolean(workerOf(app.routing)), disk: Boolean(diskOf(app.routing)) });
  if (!parsed.ok) return parsed;
  const v = parsed.value;
  const instances = v ? Math.min(v.max, Math.max(v.min, target.instances)) : target.instances;
  const moved = await prisma.hostingTarget.updateMany({ where: { id: target.id, updatedAt: target.updatedAt }, data: { autoscale: v ? (v as unknown as Prisma.InputJsonValue) : Prisma.DbNull, instances } });
  if (moved.count !== 1) return { ok: false as const, error: "routing_changed" };
  const env = await envName(ctx.organizationId, target.environmentId);
  await audit(ctx, "hosting.autoscale_changed", app.id, `${app.name} in ${env}: ${describeAutoscale(v)} (was: ${describeAutoscale(autoscaleOf(target.autoscale))})`, { targetId: target.id, autoscale: v, instances });
  return { ok: true as const };
}

/** Gradual rollout for one environment: new releases start on a share of traffic. Applies to the next deploy. */
export async function setGradualRollout(ctx: Ctx, appId: string, targetId: unknown, raw: Record<string, unknown>) {
  const app = await ownedApp(ctx.organizationId, appId);
  const target = app ? await ownedTarget(ctx.organizationId, app.id, targetId) : null;
  if (!app || !target) return { ok: false as const, error: "target_not_found" };
  const parsed = validateCanaryPolicy(raw);
  if (!parsed.ok) return parsed;
  const v = parsed.value;
  // Two versions can't share a persistent disk, so an app with one deploys all at once.
  if (v.canarySteps.length && diskOf(app.routing)) return { ok: false as const, error: "disk_no_gradual_rollouts" };
  // A background worker serves no traffic to split, so it deploys all at once.
  if (v.canarySteps.length && workerOf(app.routing)) return { ok: false as const, error: "worker_no_gradual_rollouts" };
  await prisma.hostingTarget.update({ where: { id: target.id }, data: v });
  const env = await envName(ctx.organizationId, target.environmentId);
  const before = describeCanaryPolicy({ steps: target.canarySteps, stepMinutes: target.canaryStepMinutes, autoRollback: target.canaryAutoRollback });
  const after = describeCanaryPolicy({ steps: v.canarySteps, stepMinutes: v.canaryStepMinutes, autoRollback: v.canaryAutoRollback });
  await audit(ctx, v.canarySteps.length ? "hosting.gradual_rollout_on" : "hosting.gradual_rollout_off", app.id, `New releases of ${app.name} to ${env}: ${after} (was: ${before})`, { targetId: target.id, ...v });
  return { ok: true as const };
}

export async function setAutoDeploy(ctx: Ctx, appId: string, targetId: unknown, branch: unknown) {
  const app = await ownedApp(ctx.organizationId, appId);
  const target = app ? await ownedTarget(ctx.organizationId, app.id, targetId) : null;
  if (!app || !target) return { ok: false as const, error: "target_not_found" };
  const off = branch === null || branch === "";
  if (!off && !validBranch(branch)) return { ok: false as const, error: "branch_invalid" };
  await prisma.hostingTarget.update({ where: { id: target.id }, data: off ? { autoDeployBranch: null, autoDeployUserId: null, autoDeployPendingSha: null, autoDeployPendingSince: null, autoDeployCheckState: null, autoDeployCheckNote: null } : { autoDeployBranch: branch as string, autoDeployUserId: ctx.userId } });
  const env = await envName(ctx.organizationId, target.environmentId);
  await audit(ctx, off ? "hosting.auto_deploy_off" : "hosting.auto_deploy_on", app.id, off ? `Turned off Git auto-deploy of ${app.name} to ${env}` : `Pushes to ${branch as string} now deploy ${app.name} to ${env}, through every environment rule, as the member who turned it on`, { targetId: target.id, branch: off ? null : branch });
  return { ok: true as const };
}

/** Wait for checks: pushes deploy only once the commit's GitHub checks pass. Turning it off lets a waiting commit go now. */
export async function setAutoDeployWaitChecks(ctx: Ctx, appId: string, targetId: unknown, on: unknown) {
  if (typeof on !== "boolean") return { ok: false as const, error: "invalid_payload" };
  const app = await ownedApp(ctx.organizationId, appId);
  const target = app ? await ownedTarget(ctx.organizationId, app.id, targetId) : null;
  if (!app || !target) return { ok: false as const, error: "target_not_found" };
  if (!target.autoDeployBranch) return { ok: false as const, error: "auto_deploy_off" };
  const waiting = target.autoDeployPendingSha;
  await prisma.hostingTarget.update({ where: { id: target.id }, data: on ? { autoDeployWaitChecks: true } : { autoDeployWaitChecks: false, autoDeployPendingSha: null, autoDeployPendingSince: null, autoDeployCheckState: null, autoDeployCheckNote: null } });
  const env = await envName(ctx.organizationId, target.environmentId);
  await audit(ctx, on ? "hosting.auto_deploy_wait_checks_on" : "hosting.auto_deploy_wait_checks_off", app.id,
    on ? `Pushes to ${target.autoDeployBranch} now deploy ${app.name} to ${env} only after the commit's GitHub checks pass` : `Pushes to ${target.autoDeployBranch} deploy ${app.name} to ${env} without waiting for checks again${waiting ? `; the waiting commit ${waiting.slice(0, 12)} was dropped (push again or deploy it by hand)` : ""}`,
    { targetId: target.id, on });
  return { ok: true as const };
}

/** A new secret deploy-hook URL (shown once). Replaces any earlier hook of this environment. */
export async function createDeployHook(ctx: Ctx, appId: string, targetId: unknown, branch: unknown, origin: string) {
  const app = await ownedApp(ctx.organizationId, appId);
  const target = app ? await ownedTarget(ctx.organizationId, app.id, targetId) : null;
  if (!app || !target) return { ok: false as const, error: "target_not_found" };
  if (!validBranch(branch)) return { ok: false as const, error: "branch_invalid" };
  const token = `v19dh_${randomBytes(32).toString("base64url")}`;
  await prisma.hostingTarget.update({ where: { id: target.id }, data: { deployHookHash: hashToken(token), deployHookBranch: branch, deployHookUserId: ctx.userId } });
  await audit(ctx, "hosting.deploy_hook_created", app.id, `Created a deploy hook for ${app.name} in ${await envName(ctx.organizationId, target.environmentId)} (deploys ${branch}); any earlier hook stopped working`, { targetId: target.id, branch });
  return { ok: true as const, url: `${origin}/api/hosting/hooks/${token}` };
}

export async function deleteDeployHook(ctx: Ctx, appId: string, targetId: unknown) {
  const app = await ownedApp(ctx.organizationId, appId);
  const target = app ? await ownedTarget(ctx.organizationId, app.id, targetId) : null;
  if (!app || !target) return { ok: false as const, error: "target_not_found" };
  await prisma.hostingTarget.update({ where: { id: target.id }, data: { deployHookHash: null, deployHookBranch: null, deployHookUserId: null } });
  await audit(ctx, "hosting.deploy_hook_deleted", app.id, `Deleted the deploy hook of ${app.name} in ${await envName(ctx.organizationId, target.environmentId)}`, { targetId: target.id });
  return { ok: true as const };
}

export async function setJobs(ctx: Ctx, appId: string, raw: unknown) {
  const app = await ownedApp(ctx.organizationId, appId);
  if (!app) return { ok: false as const, error: "app_not_found" };
  const parsed = validateJobs(raw);
  if (!parsed.ok) return parsed;
  await prisma.hostingApp.update({ where: { id: app.id }, data: { jobs: parsed.value as unknown as object } });
  await audit(ctx, "hosting.jobs_updated", app.id, `${app.name} now has ${parsed.value.length} scheduled ${parsed.value.length === 1 ? "job" : "jobs"}${parsed.value.length ? `: ${parsed.value.map((j) => `${j.name} (${j.schedule})`).join(", ")}` : ""}`, { jobs: parsed.value });
  return { ok: true as const };
}

/** Jobs run in exactly one environment of the app, so a schedule never fires twice. */
export async function setRunJobs(ctx: Ctx, appId: string, targetId: unknown) {
  const app = await ownedApp(ctx.organizationId, appId);
  if (!app) return { ok: false as const, error: "app_not_found" };
  const target = targetId === null || targetId === "" ? null : await ownedTarget(ctx.organizationId, app.id, targetId);
  if (targetId && !target) return { ok: false as const, error: "target_not_found" };
  await prisma.$transaction([
    prisma.hostingTarget.updateMany({ where: { appId: app.id, organizationId: ctx.organizationId }, data: { runJobs: false } }),
    ...(target ? [prisma.hostingTarget.update({ where: { id: target.id }, data: { runJobs: true } })] : []),
  ]);
  await audit(ctx, "hosting.jobs_placed", app.id, target ? `Scheduled jobs of ${app.name} now run in ${await envName(ctx.organizationId, target.environmentId)}` : `Paused all scheduled jobs of ${app.name}`, { targetId: target?.id ?? null });
  return { ok: true as const };
}

export async function requestJobRun(ctx: Ctx, appId: string, name: unknown) {
  const app = await ownedApp(ctx.organizationId, appId);
  if (!app) return { ok: false as const, error: "app_not_found" };
  const job = jobsOf(app.jobs).find((j) => j.name === name);
  if (!job) return { ok: false as const, error: "job_not_found" };
  const target = await prisma.hostingTarget.findFirst({ where: { appId: app.id, organizationId: ctx.organizationId, runJobs: true } });
  if (!target) return { ok: false as const, error: "jobs_not_placed" };
  const healthy = await prisma.hostingRollout.findFirst({ where: { targetId: target.id, kind: "release", status: "healthy", removedAt: null }, select: { id: true } });
  if (!healthy) return { ok: false as const, error: "nothing_running" };
  const pending = await prisma.hostingJobRun.count({ where: { appId: app.id, name: job.name, status: { in: ["requested", "running"] } } });
  if (pending) return { ok: false as const, error: "job_already_running" };
  const run = await prisma.hostingJobRun.create({ data: { organizationId: ctx.organizationId, serverId: target.serverId, appId: app.id, slot: target.slot, name: job.name, trigger: "manual", status: "requested", requestedByUserId: ctx.userId } });
  await audit(ctx, "hosting.job_run_requested", app.id, `Asked to run job ${job.name} of ${app.name} now (${job.command.slice(0, 80)})`, { runId: run.id, name: job.name });
  return { ok: true as const, runId: run.id };
}

/** Run a command once in the live version of one environment (members who may deploy). */
export async function requestOneOff(ctx: Ctx, appId: string, targetId: unknown, rawCommand: unknown, now = new Date()) {
  const app = await ownedApp(ctx.organizationId, appId);
  if (!app) return { ok: false as const, error: "app_not_found" };
  const target = await ownedTarget(ctx.organizationId, app.id, targetId);
  if (!target) return { ok: false as const, error: "target_not_found" };
  const checked = validateOneOffCommand(rawCommand);
  if (!checked.ok) return checked;
  const healthy = await prisma.hostingRollout.findFirst({ where: { targetId: target.id, kind: "release", status: "healthy", removedAt: null }, select: { id: true } });
  if (!healthy) return { ok: false as const, error: "nothing_running" };
  const pending = await prisma.hostingJobRun.count({ where: { appId: app.id, slot: target.slot, trigger: "one_off", status: { in: ["requested", "running"] } } });
  if (pending >= ONE_OFF_MAX_PENDING) return { ok: false as const, error: "too_many_one_offs" };
  const name = oneOffName(now, ctx.userId);
  const run = await prisma.hostingJobRun.create({ data: { organizationId: ctx.organizationId, serverId: target.serverId, appId: app.id, slot: target.slot, name, trigger: "one_off", command: checked.command, status: "requested", requestedByUserId: ctx.userId } });
  await audit(ctx, "hosting.one_off_requested", app.id, `Asked to run a one-off command in ${app.name} (${await envName(ctx.organizationId, target.environmentId)}): ${oneOffLabel(checked.command)}`, { runId: run.id, targetId: target.id });
  return { ok: true as const, runId: run.id };
}

export async function setVariables(ctx: Ctx, appId: string, raw: unknown) {
  const app = await ownedApp(ctx.organizationId, appId);
  if (!app) return { ok: false as const, error: "app_not_found" };
  const envIds = (await prisma.hostingTarget.findMany({ where: { appId: app.id, organizationId: ctx.organizationId }, select: { environmentId: true } })).map((t) => t.environmentId);
  const parsed = validateVariables(raw, envIds);
  if (!parsed.ok) return parsed;
  const before = variablesOf(app.variables);
  await prisma.hostingApp.update({ where: { id: app.id }, data: { variables: parsed.value } });
  const keys = (v: Record<string, Record<string, string>>) => new Set(Object.entries(v).flatMap(([s, m]) => Object.keys(m).map((k) => `${s}:${k}`)));
  const [b, a] = [keys(before), keys(parsed.value)];
  const added = [...a].filter((k) => !b.has(k)).length, removed = [...b].filter((k) => !a.has(k)).length;
  // Values are never written to the audit trail, only which names changed.
  await audit(ctx, "hosting.variables_updated", app.id, `Updated variables of ${app.name}: ${a.size} set (${added} added, ${removed} removed); they apply from the next deploy`, { names: [...a].sort() });
  return { ok: true as const };
}

// ---------- deploys started without a person at the screen ----------

/** A GitHub push to a branch that an environment auto-deploys from: one governed deploy per such environment. */
export async function handleHostingPushDelivery(eventKind: string, payload: unknown): Promise<Array<{ targetId: string; outcome: string }>> {
  if (eventKind !== "push") return [];
  const d = pushDecision(payload);
  if (d.action === "ignore") return [];
  const installs = await prisma.gitHubInstallation.findMany({ where: { githubInstallationId: d.installationId, status: "active", revokedAt: null, suspendedAt: null }, select: { organizationId: true }, take: 20 });
  const orgs = [...new Set(installs.map((i) => i.organizationId))];
  if (!orgs.length) return [];
  const targets = await prisma.hostingTarget.findMany({ where: { organizationId: { in: orgs }, repositoryFullName: d.repositoryFullName, autoDeployBranch: d.branch, appId: { not: null }, autoDeployUserId: { not: null } }, take: 20 });
  const results: Array<{ targetId: string; outcome: string }> = [];
  const apps = new Map((await prisma.hostingApp.findMany({ where: { id: { in: targets.map((t) => t.appId as string) } }, select: { id: true, buildMode: true, rootDirectory: true, routing: true } })).map((a) => [a.id, { root: a.buildMode === "auto" ? a.rootDirectory : "", filters: buildFiltersOf(a.routing) }]));
  const files = pushFiles(payload);
  const message = pushMessage(payload);
  for (const t of targets) {
    const app = apps.get(t.appId as string) ?? { root: "", filters: NO_BUILD_FILTERS };
    const skip = buildSkip({ files, message, filters: app.filters, rootDirectory: app.root });
    if (skip) {
      await audit({ organizationId: t.organizationId, userId: t.autoDeployUserId }, "hosting.auto_deploy_skipped", t.appId as string, `Push to ${d.branch} (${d.commitSha.slice(0, 12)}) wasn't deployed to ${await envName(t.organizationId, t.environmentId)}: ${BUILD_SKIP_TEXT[skip]}`, { targetId: t.id, commitSha: d.commitSha, rootDirectory: app.root, reason: skip });
      results.push({ targetId: t.id, outcome: skip === "skip_word" ? "skipped_by_commit" : "unchanged" });
      continue;
    }
    if (t.autoDeployWaitChecks) {
      // Deploys once the commit's checks pass (webhook or the 5-minute sweep); a newer push replaces it.
      await queueForChecks(t, d.branch, d.commitSha);
      results.push({ targetId: t.id, outcome: "waiting_for_checks" });
      continue;
    }
    const outcome = await startPushDeploy(t, d.branch, d.commitSha);
    results.push({ targetId: t.id, outcome: outcome.ok ? "deploying" : (outcome.error ?? "refused") });
  }
  return results;
}

/** POST to a deploy hook URL: deploys the hook's branch to its environment, as the member who created it. */
export async function runDeployHook(token: string, now = new Date()) {
  const t = await prisma.hostingTarget.findUnique({ where: { deployHookHash: hashToken(token) } });
  if (!t || !t.appId || !t.deployHookUserId || !t.deployHookBranch) return null;
  const minute = Math.floor(now.getTime() / 60_000);
  const res = await governedAppDeploy({ organizationId: t.organizationId, userId: t.deployHookUserId, appId: t.appId, idempotencyKey: `hosting-hook:${t.id}:${minute}`, input: { environmentId: t.environmentId, ref: t.deployHookBranch } });
  const outcome = await deployOutcome(res);
  await audit({ organizationId: t.organizationId, userId: t.deployHookUserId }, outcome.ok ? "hosting.deploy_hook_used" : "hosting.deploy_hook_refused", t.appId,
    outcome.ok ? `Deploy hook started a deploy of ${t.deployHookBranch} to ${await envName(t.organizationId, t.environmentId)}` : `Deploy hook was refused: ${outcome.approvalRequired ? "an approval is required first" : (outcome.error ?? "refused")}`,
    { targetId: t.id, executionId: outcome.executionId, error: outcome.error });
  return outcome;
}

/**
 * Requests each firewall rule matched in the last 24 hours, with the last minute it matched. null when the counts
 * can't be read (never shown as "nothing matched").
 */
async function firewallHitsFor(organizationId: string, appId: string, now: Date): Promise<FirewallRuleHits[] | null> {
  try {
    const rows = await prisma.hostingFirewallHit.groupBy({ by: ["ruleId"], where: { organizationId, appId, at: { gte: new Date(now.getTime() - 86_400_000) } }, _sum: { count: true }, _max: { at: true } });
    return rows.map((r) => ({ ruleId: r.ruleId, count: r._sum.count ?? 0, lastAt: r._max.at ? r._max.at.toISOString() : null }));
  } catch {
    return null;
  }
}
