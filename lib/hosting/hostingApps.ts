import "server-only";
/**
 * V19 Hosting apps for the cockpit: list, create and configure apps, read one app's deployments, previews,
 * logs, domains and metrics, and turn GitHub pull requests into previews. Composes hostingPlatform.ts with Prisma.
 */
import { effectiveAppVariables, sharedLayerForApp } from "@/lib/hosting/hostingSharedVariablesStore";
import { commitInfoFor } from "./hostingCommitInfoStore";
import type { CommitInfo } from "./hostingCommitInfo";
import { resolve4, resolve6 } from "node:dns/promises";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { resolveDeploymentVariables, type ConfigSnapshotRepo } from "@/lib/releaseops/deploymentConfigSnapshot";
import { domainSetup } from "@/lib/hosting/hostingDomainSetup";
import { routingOf } from "@/lib/hosting/hostingRouting";
import { cleanFacts, configPairs, domainPointsAt, serverHealth, validateHostingTarget } from "@/lib/hosting/hostingKernel";
import { reportRolloutToGitHub } from "@/lib/hosting/hostingGitHubStore";
import { appSlot, buildImageTag, defaultHost, LOG_WATCH_MS, MAX_APPS_PER_WORKSPACE, previewDecision, previewSlot, buildsOnServer, secretEnvKey, type AppInput, type BuildMode, type RouteStatus } from "@/lib/hosting/hostingPlatform";
import { releaseAddressEndsAt, releaseAddressSlot, releaseAddressState } from "@/lib/hosting/hostingReleaseAddress";
import { AUTO_DOCKERFILE } from "@/lib/hosting/zeroConfig";
import { canaryPercent, describeCanaryPolicy } from "@/lib/hosting/hostingCanary";
import { canaryView } from "@/lib/hosting/hostingCanaryStore";
import { explainFailure } from "@/lib/hosting/hostingFailure";
import { parseBuildStats } from "@/lib/hosting/hostingBuildCache";
import { variableMatrix } from "@/lib/hosting/hostingVariableMatrix";
import { previewConfig, variablesOf } from "@/lib/hosting/hostingOps";
import { buildFiltersOf, buildSkip, pushFiles, pushMessage } from "@/lib/hosting/hostingBuildFilters";
import { branchDomainOf, branchPreviewSkip, branchPreviewSlot, branchPreviewsOf, branchPushDecision, branchSlotsToRetire } from "@/lib/hosting/hostingBranchPreviews";
import { workerOf } from "@/lib/hosting/hostingWorker";

type Ctx = { organizationId: string; userId: string };
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TIER_ORDER = ["dev", "test", "qa", "uat", "stage", "preprod", "prod"];

async function audit(ctx: { organizationId: string; userId: string | null }, kind: string, subjectId: string, summary: string, detailJson?: Record<string, unknown>) {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind, subjectKind: "hosting_app", subjectId, summary, actorUserId: ctx.userId, ...(detailJson ? { detailJson } : {}) }).catch(() => undefined);
}

/** A domain's answers: [] when it has no such record, null when the lookup didn't finish (timeout, resolver failure). */
export async function lookupStrict(domain: string, resolve: (d: string) => Promise<string[]>): Promise<string[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([resolve(domain), new Promise<string[]>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), 2000); })]); }
  catch (e) { const code = (e as { code?: string }).code; return code === "ENOTFOUND" || code === "ENODATA" ? [] : null; }
  finally { if (timer) clearTimeout(timer); }
}

export function routeStatusOf(raw: unknown): RouteStatus[] {
  return Array.isArray(raw) ? (raw as RouteStatus[]).filter((r) => r && typeof r.domain === "string") : [];
}

/** Every app with its environments and what runs there now, plus servers with their latest load. */
export async function hostingOverview(organizationId: string, now = new Date()) {
  const [apps, targets, servers, environments, latest, samples, traffic, recent] = await Promise.all([
    prisma.hostingApp.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: MAX_APPS_PER_WORKSPACE }),
    prisma.hostingTarget.findMany({ where: { organizationId }, take: 500 }),
    prisma.hostingServer.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: 50, select: { id: true, name: true, status: true, facts: true, lastSeenAt: true, enrollmentExpiresAt: true } }),
    prisma.environment.findMany({ where: { organizationId }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, slug: true, tier: true } }),
    prisma.hostingRollout.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: 400, select: { id: true, appId: true, targetId: true, kind: true, status: true, commitSha: true, branch: true, pullRequestNumber: true, createdAt: true, finishedAt: true, removedAt: true, slot: true, canaryState: true, canarySteps: true, canaryStep: true, canaryStepMinutes: true, reason: true, logTail: true, port: true, healthPath: true, buildMode: true } }),
    prisma.hostingMetricSample.findMany({ where: { organizationId, at: { gt: new Date(now.getTime() - 3600_000) } }, orderBy: { at: "asc" }, take: 3000, select: { serverId: true, at: true, cpuPercent: true, memoryUsedMb: true, memoryTotalMb: true, diskUsedMb: true, diskTotalMb: true } }),
    // Each app's last 24 hours, summed per server slot; the last hour minute by minute for the card's sparkline.
    prisma.hostingSlotSample.groupBy({ by: ["serverId", "slot"], where: { organizationId, at: { gt: new Date(now.getTime() - 86_400_000) } }, _sum: { requests: true, status5xx: true }, _count: { probeOk: true } }).catch(() => []),
    prisma.hostingSlotSample.findMany({ where: { organizationId, at: { gt: new Date(now.getTime() - 3600_000) } }, orderBy: { at: "asc" }, take: 6000, select: { serverId: true, slot: true, at: true, requests: true } }).catch(() => []),
  ]);
  const [failedProbes, firing] = await Promise.all([
    prisma.hostingSlotSample.groupBy({ by: ["serverId", "slot"], where: { organizationId, at: { gt: new Date(now.getTime() - 86_400_000) }, probeOk: false }, _count: { _all: true } }).catch(() => []),
    // Alerts still firing, for "Needs you" at the top of Hosting.
    prisma.hostingAlert.findMany({ where: { organizationId, state: "firing" }, orderBy: { startedAt: "asc" }, take: 100, select: { id: true, appId: true, targetId: true, kind: true, summary: true, startedAt: true } }).catch(() => []),
  ]);
  const envById = new Map(environments.map((e) => [e.id, e]));
  const serverView = servers.map((s) => {
    const facts = cleanFacts(s.facts);
    const series = samples.filter((m) => m.serverId === s.id);
    const last = series[series.length - 1] ?? null;
    return { id: s.id, name: s.name, status: s.status, health: serverHealth(s.status, s.lastSeenAt, now), facts, lastSeenAt: s.lastSeenAt, enrollmentOpen: Boolean(s.enrollmentExpiresAt && s.enrollmentExpiresAt > now),
      load: last ? { cpuPercent: last.cpuPercent, memoryUsedMb: last.memoryUsedMb, memoryTotalMb: last.memoryTotalMb, diskUsedMb: last.diskUsedMb, diskTotalMb: last.diskTotalMb } : null,
      cpuSeries: series.map((m) => m.cpuPercent), memorySeries: series.map((m) => (m.memoryTotalMb ? (m.memoryUsedMb / m.memoryTotalMb) * 100 : 0)) };
  });
  const serverById = new Map(serverView.map((s) => [s.id, s]));
  const appView = apps.map((app) => {
    const envs = targets.filter((t) => t.appId === app.id).map((t) => {
      const env = envById.get(t.environmentId);
      const releases = latest.filter((r) => r.targetId === t.id && r.kind === "release");
      const running = releases.find((r) => r.status === "healthy" && r.canaryState !== "running") ?? null;
      const canary = releases.find((r) => r.status === "healthy" && r.canaryState === "running" && (!running || r.createdAt > running.createdAt)) ?? null;
      const last = releases[0] ?? null;
      const server = serverById.get(t.serverId);
      return { targetId: t.id, environmentId: t.environmentId, environmentName: env?.name ?? "Removed environment", tier: env?.tier ?? "dev", serverName: server?.name ?? "", serverHealth: server?.health ?? "revoked",
        url: t.domains[0] ? `https://${t.domains[0]}` : (() => { const h = defaultHost(t.slot, server?.facts.publicIp); return h ? `https://${h}` : null; })(),
        running: running ? { commitSha: running.commitSha, branch: running.branch, at: running.finishedAt ?? running.createdAt } : null,
        last: last ? { id: last.id, status: last.status, commitSha: last.commitSha, at: last.createdAt, why: last.status === "failed" ? (explainFailure({ reason: last.reason, logTail: last.logTail, port: last.port, healthPath: last.healthPath, buildMode: last.buildMode })?.title ?? null) : null } : null,
        canary: canary ? { rolloutId: canary.id, commitSha: canary.commitSha, percent: canaryPercent(canary.canarySteps, canary.canaryStep), steps: canary.canarySteps, step: canary.canaryStep, byHand: canary.canaryStepMinutes === null } : null };
    }).sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier));
    const openPreviews = new Set(latest.filter((r) => r.appId === app.id && r.kind === "preview" && r.pullRequestNumber !== null && !r.removedAt).map((r) => r.pullRequestNumber)).size;
    const mine = targets.filter((t) => t.appId === app.id);
    const owns = (x: { serverId: string; slot: string }) => mine.some((t) => t.serverId === x.serverId && t.slot === x.slot);
    const sums = traffic.filter(owns);
    const requests = sums.reduce((a, x) => a + (x._sum.requests ?? 0), 0);
    const errors = sums.reduce((a, x) => a + (x._sum.status5xx ?? 0), 0);
    const probes = sums.reduce((a, x) => a + x._count.probeOk, 0);
    const failed = failedProbes.filter(owns).reduce((a, x) => a + x._count._all, 0);
    const lastHour = new Array<number>(60).fill(0);
    for (const r of recent.filter(owns)) { const i = Math.floor((r.at.getTime() - (now.getTime() - 3600_000)) / 60_000); if (i >= 0 && i < 60) lastHour[i] += r.requests; }
    const envOfTarget = new Map(envs.map((e) => [e.targetId, e.environmentName]));
    const firingHere = firing.filter((f) => f.appId === app.id).map((f) => ({ id: f.id, kind: f.kind, summary: f.summary, startedAt: f.startedAt, environmentName: (f.targetId && envOfTarget.get(f.targetId)) || "Preview" }));
    return { id: app.id, name: app.name, slug: app.slug, repositoryFullName: app.repositoryFullName, buildMode: app.buildMode, environments: envs, openPreviews, firing: firingHere,
      traffic: { requests, errorRate: requests ? errors / requests : null, uptime: probes ? (probes - failed) / probes : null, lastHour } };
  });
  // Targets made before apps existed (image targets set up per environment) still show, grouped by repository.
  const legacy = targets.filter((t) => !t.appId).map((t) => ({ targetId: t.id, repositoryFullName: t.repositoryFullName, environmentName: envById.get(t.environmentId)?.name ?? "", serverName: serverById.get(t.serverId)?.name ?? "" }));
  return { apps: appView, legacyTargets: legacy, servers: serverView, environments };
}

export type CreateAppError = "app_limit_reached" | "app_slug_taken" | "repository_already_hosted" | "environment_not_found" | "server_not_found" | "other_target_exists" | "slot_taken" | "domain_invalid" | "too_many_domains" | "worker_has_domains";

/** Create an app and, for each chosen environment, the slot it runs in on the chosen server. */
export async function createApp(ctx: Ctx, input: AppInput, placements: Array<{ environmentId: string; serverId: string; domains: string[] }>, previewServerId: string | null): Promise<{ ok: true; appId: string } | { ok: false; error: CreateAppError; message?: string }> {
  if (await prisma.hostingApp.count({ where: { organizationId: ctx.organizationId } }) >= MAX_APPS_PER_WORKSPACE) return { ok: false, error: "app_limit_reached" };
  const [bySlug, byRepo] = await Promise.all([
    prisma.hostingApp.findFirst({ where: { organizationId: ctx.organizationId, slug: input.slug }, select: { id: true } }),
    prisma.hostingApp.findFirst({ where: { organizationId: ctx.organizationId, repositoryFullName: input.repositoryFullName }, select: { id: true } }),
  ]);
  if (byRepo) return { ok: false, error: "repository_already_hosted" };
  if (bySlug) return { ok: false, error: "app_slug_taken" };
  if (previewServerId && !(await activeServer(ctx.organizationId, previewServerId))) return { ok: false, error: "server_not_found" };
  const checked: Array<{ environmentId: string; serverId: string; slot: string; domains: string[] }> = [];
  for (const p of placements) {
    const placed = await checkPlacement(ctx.organizationId, input, p, null);
    if (!placed.ok) return placed;
    checked.push(placed.value);
  }
  const app = await prisma.$transaction(async (tx) => {
    const row = await tx.hostingApp.create({ data: { organizationId: ctx.organizationId, createdByUserId: ctx.userId, previewServerId: previewServerId ?? checked[0]?.serverId ?? null, ...input } });
    for (const c of checked) await tx.hostingTarget.create({ data: { organizationId: ctx.organizationId, appId: row.id, ...targetFields(input), environmentId: c.environmentId, serverId: c.serverId, slot: c.slot, domains: c.domains } });
    return row;
  });
  await audit(ctx, "hosting.app_created", app.id, `Created hosted app ${input.name} from ${input.repositoryFullName} (${buildLabel(input)}, port ${input.port}, health ${input.healthPath}) in ${checked.length} environment${checked.length === 1 ? "" : "s"}`);
  return { ok: true, appId: app.id };
}

/** How an app is built, in words, for audit entries. */
function buildLabel(input: Pick<AppInput, "buildMode" | "dockerfilePath" | "imageRepository"> & { rootDirectory?: string }): string {
  if (input.buildMode === "auto") return `built on the server, framework detected automatically${input.rootDirectory ? ` in ${input.rootDirectory}` : ""}`;
  return input.buildMode === "dockerfile" ? `built on the server from ${input.dockerfilePath}` : `image ${input.imageRepository}`;
}

/** Targets and rollouts only know "dockerfile" builds: an automatic build is a Dockerfile build of the one V19 writes. */
export function rolloutDockerfile(app: { buildMode: string; dockerfilePath: string }): string {
  return app.buildMode === "auto" ? AUTO_DOCKERFILE : app.dockerfilePath;
}

function targetFields(input: Pick<AppInput, "repositoryFullName" | "buildMode" | "dockerfilePath" | "imageRepository" | "port" | "healthPath">) {
  const server = buildsOnServer(input.buildMode);
  return { repositoryFullName: input.repositoryFullName, buildMode: server ? "dockerfile" : "image", dockerfilePath: server ? rolloutDockerfile(input) : null, imageRepository: input.imageRepository, port: input.port, healthPath: input.healthPath };
}

async function activeServer(organizationId: string, serverId: string) {
  if (!ID_RE.test(serverId)) return null;
  return prisma.hostingServer.findFirst({ where: { id: serverId, organizationId, status: { not: "revoked" } }, select: { id: true, name: true } });
}

async function checkPlacement(organizationId: string, input: Pick<AppInput, "slug" | "repositoryFullName" | "imageRepository" | "port" | "healthPath">, p: { environmentId: string; serverId: string; domains: string[] }, appId: string | null): Promise<{ ok: true; value: { environmentId: string; serverId: string; slot: string; domains: string[]; environmentName: string; serverName: string } } | { ok: false; error: CreateAppError; message?: string }> {
  const environment = ID_RE.test(p.environmentId) ? await prisma.environment.findFirst({ where: { id: p.environmentId, organizationId }, select: { id: true, slug: true, name: true } }) : null;
  if (!environment) return { ok: false, error: "environment_not_found" };
  const server = await activeServer(organizationId, p.serverId);
  if (!server) return { ok: false, error: "server_not_found" };
  const domains = validateHostingTarget({ repositoryFullName: input.repositoryFullName, imageRepository: input.imageRepository || "v19/app", port: input.port, healthPath: input.healthPath, domains: p.domains });
  if (!domains.ok) return { ok: false, error: domains.error === "too_many_domains" ? "too_many_domains" : "domain_invalid" };
  const key = { environmentId_repositoryFullName: { environmentId: environment.id, repositoryFullName: input.repositoryFullName } };
  const [image, workflow, hosted] = await Promise.all([prisma.serviceDeploymentTarget.findUnique({ where: key }), prisma.workflowDeploymentTarget.findUnique({ where: key }), prisma.hostingTarget.findUnique({ where: key })]);
  if (image || workflow) return { ok: false, error: "other_target_exists", message: `${input.repositoryFullName} in ${environment.name} already deploys with ${image ? "an AWS image target" : "a workflow target"}. Remove it first.` };
  if (hosted && hosted.appId !== appId) return { ok: false, error: "other_target_exists", message: `${input.repositoryFullName} in ${environment.name} already has a hosting target. Remove it in Hosting first.` };
  const slot = appSlot(input.slug, environment.slug);
  const clash = await prisma.hostingTarget.findFirst({ where: { serverId: server.id, slot, NOT: { environmentId: environment.id, repositoryFullName: input.repositoryFullName } }, select: { id: true } });
  if (clash) return { ok: false, error: "slot_taken" };
  return { ok: true, value: { environmentId: environment.id, serverId: server.id, slot, domains: domains.value.domains, environmentName: environment.name, serverName: server.name } };
}

/** Change an app's build and run settings; every environment's target follows (applies from the next deploy). */
export async function updateApp(ctx: Ctx, appId: string, input: AppInput, previewServerId: string | null): Promise<{ ok: true } | { ok: false; error: "app_not_found" | "app_slug_taken" | "server_not_found" | "repository_locked" }> {
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId } });
  if (!app) return { ok: false, error: "app_not_found" };
  if (input.repositoryFullName !== app.repositoryFullName || input.slug !== app.slug) return { ok: false, error: "repository_locked" };
  if (previewServerId && !(await activeServer(ctx.organizationId, previewServerId))) return { ok: false, error: "server_not_found" };
  await prisma.$transaction([
    prisma.hostingApp.update({ where: { id: app.id }, data: { name: input.name, buildMode: input.buildMode, dockerfilePath: input.dockerfilePath, imageRepository: input.imageRepository, rootDirectory: input.rootDirectory, installCommand: input.installCommand, buildCommand: input.buildCommand, startCommand: input.startCommand, port: input.port, healthPath: input.healthPath, previewsEnabled: input.previewsEnabled, secretNames: input.secretNames, previewServerId } }),
    prisma.hostingTarget.updateMany({ where: { appId: app.id, organizationId: ctx.organizationId }, data: targetFields(input) }),
  ]);
  const changes = [
    app.buildMode !== input.buildMode || app.dockerfilePath !== input.dockerfilePath || app.imageRepository !== input.imageRepository || app.rootDirectory !== input.rootDirectory ? `build: ${buildLabel(input)}` : null,
    app.installCommand !== input.installCommand || app.buildCommand !== input.buildCommand || app.startCommand !== input.startCommand ? `commands: install ${input.installCommand ?? "detected"}, build ${input.buildCommand ?? "detected"}, start ${input.startCommand ?? "detected"}` : null,
    app.port !== input.port ? `port ${input.port}` : null,
    app.healthPath !== input.healthPath ? `health ${input.healthPath}` : null,
    app.secretNames.join(",") !== input.secretNames.join(",") ? `secrets: ${input.secretNames.join(", ") || "none"}` : null,
    app.previewsEnabled !== input.previewsEnabled ? `previews ${input.previewsEnabled ? "on" : "off"}` : null,
  ].filter(Boolean);
  await audit(ctx, "hosting.app_updated", app.id, `Changed hosted app ${input.name}${changes.length ? `: ${changes.join("; ")}` : ""}. Applies from the next deploy.`);
  return { ok: true };
}

/** Run the app in one more environment, or move it / change its domains there. */
export async function placeApp(ctx: Ctx, appId: string, placement: { environmentId: string; serverId: string; domains: string[] }): Promise<{ ok: true } | { ok: false; error: CreateAppError | "app_not_found"; message?: string }> {
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId } });
  if (!app) return { ok: false, error: "app_not_found" };
  const input = { slug: app.slug, repositoryFullName: app.repositoryFullName, buildMode: app.buildMode as BuildMode, dockerfilePath: app.dockerfilePath, imageRepository: app.imageRepository, port: app.port, healthPath: app.healthPath };
  // A background worker has no address: no custom domains in any environment.
  if (workerOf(app.routing) && placement.domains.some((d) => typeof d === "string" && d.trim())) return { ok: false, error: "worker_has_domains", message: `${app.name} runs as a background worker, which has no web address. Switch it back to a web service in Settings first.` };
  const placed = await checkPlacement(ctx.organizationId, input, placement, app.id);
  if (!placed.ok) return placed;
  const c = placed.value;
  const key = { environmentId_repositoryFullName: { environmentId: c.environmentId, repositoryFullName: app.repositoryFullName } };
  await prisma.hostingTarget.upsert({ where: key, create: { organizationId: ctx.organizationId, appId: app.id, ...targetFields(input), environmentId: c.environmentId, serverId: c.serverId, slot: c.slot, domains: c.domains }, update: { serverId: c.serverId, slot: c.slot, domains: c.domains } });
  await audit(ctx, "hosting.app_placed", app.id, `${app.name} in ${c.environmentName} runs on hosting server ${c.serverName} (slot ${c.slot}${c.domains.length ? `, ${c.domains.join(", ")}` : ""})`);
  return { ok: true };
}

export async function unplaceApp(ctx: Ctx, appId: string, targetId: string): Promise<boolean> {
  if (!ID_RE.test(targetId)) return false;
  const removed = await prisma.hostingTarget.deleteMany({ where: { id: targetId, appId, organizationId: ctx.organizationId } });
  if (removed.count) await audit(ctx, "hosting.app_unplaced", appId, "Removed the app from one environment; its server stops routing its domains there");
  return removed.count > 0;
}

export async function deleteApp(ctx: Ctx, appId: string): Promise<boolean> {
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { id: true, name: true } });
  if (!app) return false;
  await prisma.$transaction([
    prisma.hostingTarget.deleteMany({ where: { appId: app.id, organizationId: ctx.organizationId } }),
    prisma.hostingRollout.updateMany({ where: { appId: app.id, organizationId: ctx.organizationId, kind: { in: ["preview", "upload", "snapshot"] }, removedAt: null }, data: { removedAt: new Date() } }),
    prisma.hostingUpload.deleteMany({ where: { appId: app.id, organizationId: ctx.organizationId } }),
    prisma.hostingApp.delete({ where: { id: app.id } }),
  ]);
  // Databases linked to the app stay (they may hold data); the app is unlinked from them.
  const linked = await prisma.hostingDatabase.findMany({ where: { organizationId: ctx.organizationId, appIds: { has: app.id } }, select: { id: true, appIds: true } }).catch(() => []);
  for (const db of linked) await prisma.hostingDatabase.update({ where: { id: db.id }, data: { appIds: db.appIds.filter((id) => id !== app.id) } }).catch(() => undefined);
  await audit(ctx, "hosting.app_deleted", app.id, `Deleted hosted app ${app.name}; its servers stop routing it. Deployment history is kept.`);
  return true;
}

/** Everything the app page shows. */
export async function appDetail(organizationId: string, appId: string, now = new Date()) {
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId } });
  if (!app) return null;
  const [targets, rollouts, environments, secrets] = await Promise.all([
    prisma.hostingTarget.findMany({ where: { appId: app.id, organizationId } }),
    prisma.hostingRollout.findMany({ where: { appId: app.id, organizationId }, orderBy: { createdAt: "desc" }, take: 150 }),
    prisma.environment.findMany({ where: { organizationId }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, slug: true, tier: true } }),
    prisma.releaseSecret.findMany({ where: { organizationId }, select: { name: true, environmentId: true }, take: 500 }),
  ]);
  const serverIds = [...new Set([...targets.map((t) => t.serverId), ...rollouts.map((r) => r.serverId), ...(app.previewServerId ? [app.previewServerId] : [])])];
  const executionIds = rollouts.map((r) => r.executionId).filter((id): id is string => Boolean(id));
  const userIds = [...new Set(rollouts.flatMap((r) => [r.triggeredByUserId, r.canaryEndedByUserId]).filter((id): id is string => Boolean(id)))];
  const [servers, executions, users, samples, variables, commits] = await Promise.all([
    prisma.hostingServer.findMany({ where: { id: { in: serverIds }, organizationId }, select: { id: true, name: true, status: true, facts: true, lastSeenAt: true, routeStatus: true } }),
    executionIds.length ? prisma.deploymentExecution.findMany({ where: { id: { in: executionIds }, organizationId }, select: { id: true, status: true, conclusion: true, rollbackOfExecutionId: true, promotedFromExecutionId: true, artifactDigest: true } }) : Promise.resolve([]),
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }) : Promise.resolve([]),
    prisma.hostingMetricSample.findMany({ where: { organizationId, serverId: { in: serverIds }, at: { gt: new Date(now.getTime() - 6 * 3600_000) } }, orderBy: { at: "asc" }, take: 2000, select: { serverId: true, at: true, cpuPercent: true, memoryUsedMb: true, memoryTotalMb: true, diskUsedMb: true, diskTotalMb: true, apps: true } }),
    Promise.all(targets.map(async (t) => ({ environmentId: t.environmentId, list: await resolveDeploymentVariables(prisma as unknown as ConfigSnapshotRepo, { organizationId, environmentId: t.environmentId }).catch(() => []) }))),
    // Commit titles from GitHub, best-effort and bounded: the page never waits more than 2.5 seconds for them.
    commitInfoFor(organizationId, rollouts.filter((r) => r.kind === "release" || r.kind === "preview").map((r) => ({ repo: r.repositoryFullName, sha: r.commitSha, branch: r.branch }))).catch(() => new Map<string, CommitInfo>()),
  ]);
  // Failed deploys get a plain-words explanation, read from the end of their build and app output (newest 8 only).
  const failedIds = rollouts.filter((r) => r.status === "failed").slice(0, 8).map((r) => r.id);
  const failedLines = new Map(await Promise.all(failedIds.map(async (id) => [id, (await prisma.hostingLogChunk.findMany({ where: { organizationId, rolloutId: id, stream: { in: ["build", "app"] } }, orderBy: { id: "desc" }, take: 200, select: { text: true } }).catch(() => [])).reverse().flatMap((c) => c.text.split("\n"))] as const)));
  const envById = new Map(environments.map((e) => [e.id, e]));
  const serverById = new Map(servers.map((s) => [s.id, { ...s, facts: cleanFacts(s.facts), health: serverHealth(s.status, s.lastSeenAt, now) }]));
  const execById = new Map(executions.map((e) => [e.id, e]));
  const userById = new Map(users.map((u) => [u.id, u.name || u.email]));
  const rolloutView = (r: (typeof rollouts)[number]) => {
    const execution = r.executionId ? execById.get(r.executionId) : undefined;
    return { id: r.id, kind: r.kind, environmentId: r.environmentId, slot: r.slot, status: r.status, reason: r.reason, commitSha: r.commitSha, branch: r.branch, buildMode: r.buildMode, builtImageId: r.builtImageId,
      image: r.builtImageId ?? (r.buildMode === "dockerfile" ? buildImageTag(r.slot, r.commitSha) : r.image), pullRequestNumber: r.pullRequestNumber, pullRequestTitle: r.pullRequestTitle,
      executionId: r.executionId, rollback: Boolean(execution?.rollbackOfExecutionId), promoted: Boolean(execution?.promotedFromExecutionId), executionStatus: execution?.status ?? null, executionConclusion: execution?.conclusion ?? null,
      triggeredBy: r.triggeredByUserId ? (userById.get(r.triggeredByUserId) ?? null) : null, createdAt: r.createdAt, startedAt: r.startedAt, finishedAt: r.finishedAt, removedAt: r.removedAt,
      logsWatched: Boolean(r.logsWatchedUntil && r.logsWatchedUntil > now), buildStats: parseBuildStats(r.buildStats),
      commit: commits.get(`${r.repositoryFullName.toLowerCase()}@${r.commitSha}`) ?? null,
      canary: canaryView(r, r.canaryEndedByUserId ? (userById.get(r.canaryEndedByUserId) ?? "a former member") : null),
      failure: r.status === "failed" ? explainFailure({ reason: r.reason, logTail: r.logTail, lines: failedLines.get(r.id) ?? [], port: r.port, healthPath: r.healthPath, buildMode: r.buildMode }) : null };
  };
  const domainChecks = await Promise.all(targets.flatMap((t) => t.domains.map(async (domain) => {
    const [ipv4, ipv6] = await Promise.all([lookupStrict(domain, resolve4), lookupStrict(domain, resolve6)]);
    return { targetId: t.id, domain, ipv4, ipv6, dns: domainPointsAt(ipv4 ?? [], serverById.get(t.serverId)?.facts.publicIp) };
  })));
  const appRouting = routingOf(app.routing);
  const redirectTo = new Map(appRouting.domainRedirects.map((r) => [r.from, r.to]));
  const environmentsView = targets.map((t) => {
    const env = envById.get(t.environmentId);
    const server = serverById.get(t.serverId);
    const releases = rollouts.filter((r) => r.targetId === t.id && r.kind === "release");
    const current = releases.find((r) => r.status === "healthy" && r.canaryState !== "running") ?? null;
    // A gradual rollout in progress: the new version serves a share of traffic beside current.
    const canary = releases.find((r) => r.status === "healthy" && r.canaryState === "running" && (!current || r.createdAt > current.createdAt)) ?? null;
    const routes = routeStatusOf(server?.routeStatus);
    const host = defaultHost(t.slot, server?.facts.publicIp);
    const domains = [...(host ? [{ domain: host, kind: "default" as const }] : []), ...t.domains.map((d) => ({ domain: d, kind: "custom" as const }))].map((d) => {
      const tls = routes.find((r) => r.domain === d.domain) ?? null;
      const check = d.kind === "custom" ? domainChecks.find((c) => c.targetId === t.id && c.domain === d.domain) : undefined;
      return { ...d, redirectsTo: d.kind === "custom" ? (redirectTo.get(d.domain) ?? null) : null, dns: d.kind === "default" ? "points_here" : (check?.dns ?? "unknown_server_ip"), https: tls,
        setup: d.kind === "custom" ? domainSetup({ domain: d.domain, publicIp: server?.facts.publicIp, ipv4: check?.ipv4 ?? null, ipv6: check?.ipv6 ?? null, https: tls, siblings: t.domains }) : null };
    });
    return { targetId: t.id, environmentId: t.environmentId, environmentName: env?.name ?? "Removed environment", environmentSlug: env?.slug ?? "", tier: env?.tier ?? "dev", slot: t.slot,
      maintenance: appRouting.maintenance.environmentIds.includes(t.environmentId),
      server: server ? { id: server.id, name: server.name, health: server.health, publicIp: server.facts.publicIp ?? null } : null,
      // A custom domain is the address only once it reaches this server over HTTPS; until then the default address is.
      url: (() => { const d = domains.find((x) => x.kind === "custom" && x.setup?.step === "ready" && !x.redirectsTo) ?? domains.find((x) => x.kind === "custom" && x.setup?.step === "ready") ?? domains.find((x) => x.kind === "default") ?? domains[0]; return d ? `https://${d.domain}` : null; })(), domains,
      current: current ? rolloutView(current) : null, canary: canary ? rolloutView(canary) : null, latest: releases[0] ? rolloutView(releases[0]) : null,
      gradualRollout: { steps: t.canarySteps, stepMinutes: t.canaryStepMinutes, autoRollback: t.canaryAutoRollback, describe: describeCanaryPolicy({ steps: t.canarySteps, stepMinutes: t.canaryStepMinutes, autoRollback: t.canaryAutoRollback }) },
      variables: (variables.find((v) => v.environmentId === t.environmentId)?.list ?? []).map((v) => ({ key: v.key, value: v.value })) };
  }).sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier));
  // Previews: newest rollout per pull request.
  const previewMap = new Map<number, (typeof rollouts)[number]>();
  for (const r of rollouts) if (r.kind === "preview" && r.pullRequestNumber && !previewMap.has(r.pullRequestNumber)) previewMap.set(r.pullRequestNumber, r);
  const previews = [...previewMap.values()].map((r) => {
    const host = defaultHost(r.slot, serverById.get(r.serverId)?.facts.publicIp);
    return { ...rolloutView(r), url: host && !r.removedAt ? `https://${host}` : null, serverName: serverById.get(r.serverId)?.name ?? "" };
  });
  // Branch previews: newest rollout per branch slot (previews without a pull request).
  const branchMap = new Map<string, (typeof rollouts)[number]>();
  for (const r of rollouts) if (r.kind === "preview" && !r.pullRequestNumber && !branchMap.has(r.slot)) branchMap.set(r.slot, r);
  // A branch with its own domain: what DNS says and whether the server serves it over HTTPS yet.
  const chosenBranches = branchPreviewsOf(app.routing);
  const branchPreviews = await Promise.all([...branchMap.values()].slice(0, 20).map(async (r) => {
    const server = serverById.get(r.serverId);
    const host = defaultHost(r.slot, server?.facts.publicIp);
    const domain = !r.removedAt && r.branch ? branchDomainOf(chosenBranches, r.branch) : null;
    let ownDomain: { domain: string; setup: ReturnType<typeof domainSetup> } | null = null;
    if (domain) {
      const [ipv4, ipv6] = await Promise.all([lookupStrict(domain, resolve4), lookupStrict(domain, resolve6)]);
      const tls = routeStatusOf(server?.routeStatus).find((x) => x.domain === domain) ?? null;
      ownDomain = { domain, setup: domainSetup({ domain, publicIp: server?.facts.publicIp, ipv4, ipv6, https: tls, siblings: [domain] }) };
    }
    const url = r.removedAt ? null : ownDomain?.setup.step === "ready" ? `https://${ownDomain.domain}` : host ? `https://${host}` : null;
    return { ...rolloutView(r), url, ownDomain, serverName: server?.name ?? "" };
  }));
  // Folder deployments from `vxl host deploy`: each has its own address until a newer one retires it.
  const uploads = rollouts.filter((r) => r.kind === "upload").slice(0, 20).map((r) => {
    const host = defaultHost(r.slot, serverById.get(r.serverId)?.facts.publicIp);
    return { ...rolloutView(r), url: host && !r.removedAt ? `https://${host}` : null, serverName: serverById.get(r.serverId)?.name ?? "" };
  });
  // Each release's own address: the newest copy of it on the preview server, if it was ever opened.
  const copyBySlot = new Map<string, (typeof rollouts)[number]>();
  for (const r of rollouts) if (r.kind === "snapshot" && !copyBySlot.has(r.slot)) copyBySlot.set(r.slot, r);
  const addressOf = (releaseId: string) => {
    const slot = releaseAddressSlot(app.slug, releaseId);
    const copy = copyBySlot.get(slot) ?? null;
    const state = releaseAddressState(copy);
    const host = copy ? defaultHost(slot, serverById.get(copy.serverId)?.facts.publicIp) : null;
    return copy && state ? { state, url: host ? `https://${host}` : null, openedAt: copy.createdAt, endsAt: releaseAddressEndsAt(copy.createdAt), reason: copy.reason } : null;
  };
  const slots = new Set([...targets.map((t) => t.slot), ...previews.filter((p) => !p.removedAt).map((p) => p.slot), ...branchPreviews.filter((p) => !p.removedAt).map((p) => p.slot), ...uploads.filter((u) => !u.removedAt).map((u) => u.slot), ...[...copyBySlot.values()].filter((c) => !c.removedAt).map((c) => c.slot)]);
  const metrics = servers.map((s) => {
    const series = samples.filter((m) => m.serverId === s.id);
    return { serverId: s.id, serverName: s.name,
      points: series.map((m) => ({ at: m.at, cpuPercent: m.cpuPercent, memoryPercent: m.memoryTotalMb ? (m.memoryUsedMb / m.memoryTotalMb) * 100 : 0, diskPercent: m.diskTotalMb ? (m.diskUsedMb / m.diskTotalMb) * 100 : 0 })),
      latest: series.length ? series[series.length - 1] : null,
      apps: [...slots].map((slot) => ({ slot, points: series.map((m) => { const a = (Array.isArray(m.apps) ? m.apps as Array<{ slot: string; cpuPercent: number; memoryMb: number }> : []).find((x) => x.slot === slot); return { at: m.at, cpuPercent: a?.cpuPercent ?? null, memoryMb: a?.memoryMb ?? null }; }) })).filter((a) => a.points.some((p) => p.cpuPercent !== null)) };
  });
  const secretNames = [...new Set(secrets.map((s) => s.name))].sort();
  const shared = await sharedLayerForApp(organizationId, app.id);
  return {
    app: { id: app.id, name: app.name, slug: app.slug, repositoryFullName: app.repositoryFullName, buildMode: app.buildMode, dockerfilePath: app.dockerfilePath, imageRepository: app.imageRepository, rootDirectory: app.rootDirectory, installCommand: app.installCommand, buildCommand: app.buildCommand, startCommand: app.startCommand, port: app.port, healthPath: app.healthPath, previewsEnabled: app.previewsEnabled, previewServerId: app.previewServerId, secretNames: app.secretNames, createdAt: app.createdAt },
    environments: environmentsView,
    releases: rollouts.filter((r) => r.kind === "release").map((r) => ({ ...rolloutView(r), address: addressOf(r.id) })),
    previews,
    branchPreviews,
    uploads,
    metrics,
    availableSecrets: secretNames,
    allEnvironments: environments,
    // Shared variables linked to this app (Hosting → Shared variables), by name and scope; values show in the matrix.
    sharedVariables: Object.entries(shared).flatMap(([scope, values]) => Object.keys(values).map((key) => ({ key, scope }))).sort((a, b) => a.key.localeCompare(b.key)),
    // What each environment gets, variable by variable (names of secrets only, never their values).
    variableMatrix: variableMatrix({
      environments: environmentsView.map((e) => {
        const running = e.current ? rollouts.find((r) => r.id === e.current!.id) : undefined;
        return { environmentId: e.environmentId, environmentName: e.environmentName, tier: e.tier, variables: e.variables,
          running: running && Array.isArray(running.config) ? configPairs(running.config).filter(([k]) => !/^(PORT|V19_[A-Z0-9_]*)$/.test(k)) : null };
      }),
      appVariables: variablesOf(app.variables),
      sharedVariables: shared,
      secrets: app.secretNames.map((n) => ({ key: secretEnvKey(n), environmentIds: secrets.filter((s) => s.name === n).map((s) => s.environmentId) })),
    }),
  };
}

/** Log lines of one rollout after `afterId` (oldest first), and its status. */
export async function rolloutLogs(organizationId: string, rolloutId: string, afterId: bigint, stream: "all" | "build" | "deploy" | "app" = "all") {
  if (!ID_RE.test(rolloutId)) return null;
  const rollout = await prisma.hostingRollout.findFirst({ where: { id: rolloutId, organizationId }, select: { id: true, status: true, reason: true, logTail: true, startedAt: true, finishedAt: true, createdAt: true, logsWatchedUntil: true } });
  if (!rollout) return null;
  const chunks = await prisma.hostingLogChunk.findMany({ where: { rolloutId, organizationId, id: { gt: afterId }, ...(stream === "all" ? {} : { stream }) }, orderBy: { id: "asc" }, take: 1000, select: { id: true, stream: true, text: true, createdAt: true } });
  return { rollout: { ...rollout, logsWatched: Boolean(rollout.logsWatchedUntil && rollout.logsWatchedUntil > new Date()) }, lines: chunks.map((c) => ({ id: c.id.toString(), stream: c.stream, text: c.text, at: c.createdAt })) };
}

/** Ask the server to stream the app's own output for the next 2 minutes (renewed while someone watches). */
export async function watchRolloutLogs(organizationId: string, rolloutId: string): Promise<boolean> {
  if (!ID_RE.test(rolloutId)) return false;
  const moved = await prisma.hostingRollout.updateMany({ where: { id: rolloutId, organizationId, status: "healthy", removedAt: null }, data: { logsWatchedUntil: new Date(Date.now() + LOG_WATCH_MS) } });
  return moved.count === 1;
}

/**
 * Plain variables a preview, folder deployment or release address runs with: those of the app's earliest environment
 * (dev before staging before production), then the app's own variables for all environments, for that environment,
 * for all previews and (pull requests only) for the preview's branch. Never secrets.
 */
export async function devVariables(app: { id: string; organizationId: string }, branch: string | null = null): Promise<Array<[string, string]>> {
  const envIds = (await prisma.hostingTarget.findMany({ where: { appId: app.id, organizationId: app.organizationId }, select: { environmentId: true } })).map((t) => t.environmentId);
  const tiers = envIds.length ? await prisma.environment.findMany({ where: { organizationId: app.organizationId, id: { in: envIds } }, select: { id: true, tier: true } }) : [];
  const devEnv = [...tiers].sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier))[0];
  const [variables, row] = await Promise.all([
    devEnv ? resolveDeploymentVariables(prisma as unknown as ConfigSnapshotRepo, { organizationId: app.organizationId, environmentId: devEnv.id }).catch(() => []) : Promise.resolve([]),
    prisma.hostingApp.findFirst({ where: { id: app.id, organizationId: app.organizationId }, select: { variables: true } }),
  ]);
  return previewConfig(variables.map((v) => [v.key, v.value] as [string, string]), await effectiveAppVariables(app.organizationId, app.id, row?.variables), devEnv?.id ?? null, branch);
}

/**
 * React to a GitHub pull_request delivery: same-repository pull requests of apps with previews on get their own
 * preview built from the head commit on the app's preview server; closing the pull request removes it.
 * Previews receive the plain variables of the app's first environment and never any secrets.
 */
export async function handleHostingPreviewDelivery(eventKind: string, payload: unknown): Promise<Array<{ appId: string; outcome: string }>> {
  if (eventKind !== "pull_request") return [];
  const decision = previewDecision(payload);
  if (decision.action === "ignore") return [];
  const installs = await prisma.gitHubInstallation.findMany({ where: { githubInstallationId: decision.installationId, status: "active", revokedAt: null, suspendedAt: null }, select: { organizationId: true }, take: 20 });
  const orgs = [...new Set(installs.map((i) => i.organizationId))];
  if (!orgs.length) return [];
  const apps = await prisma.hostingApp.findMany({ where: { organizationId: { in: orgs }, repositoryFullName: decision.repositoryFullName }, take: 20 });
  const results: Array<{ appId: string; outcome: string }> = [];
  for (const app of apps) {
    const slot = previewSlot(app.slug, decision.number);
    if (decision.action === "remove") {
      const now = new Date();
      const rows = await prisma.hostingRollout.findMany({ where: { appId: app.id, organizationId: app.organizationId, kind: "preview", pullRequestNumber: decision.number, removedAt: null }, select: { id: true } });
      if (!rows.length) { results.push({ appId: app.id, outcome: "no_preview" }); continue; }
      await prisma.hostingRollout.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { removedAt: now, status: "removed", finishedAt: now } });
      await audit({ organizationId: app.organizationId, userId: null }, "hosting.preview_removed", app.id, `Pull request #${decision.number} closed: removed its preview of ${app.name}`, { pullRequestNumber: decision.number });
      results.push({ appId: app.id, outcome: "removed" });
      continue;
    }
    if (!app.previewsEnabled) { results.push({ appId: app.id, outcome: "previews_off" }); continue; }
    if (workerOf(app.routing)) { results.push({ appId: app.id, outcome: "worker_no_previews" }); continue; }
    if (!buildsOnServer(app.buildMode)) { results.push({ appId: app.id, outcome: "previews_need_server_builds" }); continue; }
    const server = app.previewServerId ? await prisma.hostingServer.findFirst({ where: { id: app.previewServerId, organizationId: app.organizationId, status: "active" }, select: { id: true } }) : null;
    if (!server) { results.push({ appId: app.id, outcome: "no_preview_server" }); continue; }
    const existing = await prisma.hostingRollout.findFirst({ where: { appId: app.id, kind: "preview", pullRequestNumber: decision.number, commitSha: decision.commitSha, removedAt: null }, select: { id: true } });
    if (existing) { results.push({ appId: app.id, outcome: "already_building" }); continue; }
    // The pull request's preview takes over from the branch's own preview, so the branch isn't built twice.
    const branchSlot = branchPreviewSlot(app.slug, decision.branch);
    await prisma.hostingRollout.updateMany({ where: { appId: app.id, organizationId: app.organizationId, kind: "preview", pullRequestNumber: null, slot: branchSlot, removedAt: null }, data: { removedAt: new Date(), status: "removed", finishedAt: new Date() } }).catch(() => undefined);
    const config: Array<[string, string]> = [...await devVariables(app, decision.branch), ["V19_PREVIEW", "1"], ["V19_PULL_REQUEST", String(decision.number)]];
    const preview = await prisma.hostingRollout.create({ data: {
      organizationId: app.organizationId, appId: app.id, serverId: server.id, repositoryFullName: app.repositoryFullName, slot, kind: "preview",
      pullRequestNumber: decision.number, pullRequestTitle: decision.title, branch: decision.branch, commitSha: decision.commitSha,
      buildMode: "dockerfile", dockerfilePath: rolloutDockerfile(app), image: buildImageTag(slot, decision.commitSha), port: app.port, healthPath: app.healthPath, domains: [], config,
    } });
    await audit({ organizationId: app.organizationId, userId: null }, "hosting.preview_started", app.id, `Pull request #${decision.number} (${decision.branch} @ ${decision.commitSha.slice(0, 12)}): building a preview of ${app.name}`, { pullRequestNumber: decision.number, commitSha: decision.commitSha });
    await reportRolloutToGitHub(app.organizationId, preview.id);
    results.push({ appId: app.id, outcome: "building" });
  }
  return results;
}

/**
 * Branch previews: a GitHub push to a branch the app chose (Settings → Previews) builds that branch on the preview
 * server at an address that follows the branch across pushes. Skipped for branches an environment auto-deploys
 * from and branches with an open pull request (which have that pull request's preview). Deleting the branch
 * removes it; at most 10 stay live per app and two weeks without a push removes one. Plain variables only, never
 * V19 secrets, like every preview.
 */
export async function handleHostingBranchPreviewDelivery(eventKind: string, payload: unknown): Promise<Array<{ appId: string; outcome: string }>> {
  if (eventKind !== "push") return [];
  const d = branchPushDecision(payload);
  if (d.action === "ignore") return [];
  const installs = await prisma.gitHubInstallation.findMany({ where: { githubInstallationId: d.installationId, status: "active", revokedAt: null, suspendedAt: null }, select: { organizationId: true }, take: 20 });
  const orgs = [...new Set(installs.map((i) => i.organizationId))];
  if (!orgs.length) return [];
  const apps = await prisma.hostingApp.findMany({ where: { organizationId: { in: orgs }, repositoryFullName: d.repositoryFullName }, take: 20 });
  const results: Array<{ appId: string; outcome: string }> = [];
  for (const app of apps) {
    const slot = branchPreviewSlot(app.slug, d.branch);
    const live = { appId: app.id, organizationId: app.organizationId, kind: "preview", pullRequestNumber: null, slot, removedAt: null };
    if (d.action === "remove") {
      const now = new Date();
      const removed = await prisma.hostingRollout.updateMany({ where: live, data: { removedAt: now, status: "removed", finishedAt: now } });
      if (removed.count) await audit({ organizationId: app.organizationId, userId: null }, "hosting.branch_preview_removed", app.id, `Branch ${d.branch} was deleted: removed its preview of ${app.name}`, { branch: d.branch });
      results.push({ appId: app.id, outcome: removed.count ? "removed" : "no_preview" });
      continue;
    }
    const chosen = branchPreviewsOf(app.routing);
    const patterns = chosen.branches;
    if (!patterns.length) { results.push({ appId: app.id, outcome: "not_chosen" }); continue; }
    if (!app.previewsEnabled) { results.push({ appId: app.id, outcome: "previews_off" }); continue; }
    if (workerOf(app.routing)) { results.push({ appId: app.id, outcome: "worker_no_previews" }); continue; }
    if (!buildsOnServer(app.buildMode)) { results.push({ appId: app.id, outcome: "previews_need_server_builds" }); continue; }
    const [targets, openPull, sameCommit, current] = await Promise.all([
      prisma.hostingTarget.findMany({ where: { appId: app.id, organizationId: app.organizationId, autoDeployBranch: { not: null } }, select: { autoDeployBranch: true } }),
      prisma.hostingRollout.findFirst({ where: { appId: app.id, organizationId: app.organizationId, kind: "preview", pullRequestNumber: { not: null }, branch: d.branch, removedAt: null }, select: { id: true } }),
      prisma.hostingRollout.findFirst({ where: { ...live, commitSha: d.commitSha }, select: { id: true } }),
      prisma.hostingRollout.findFirst({ where: { ...live, status: { notIn: ["failed", "removed", "superseded"] } }, select: { id: true } }),
    ]);
    const skip = branchPreviewSkip({ patterns, branch: d.branch, autoDeployBranches: targets.map((t) => t.autoDeployBranch as string), openPullRequestPreview: Boolean(openPull), sameCommitLive: Boolean(sameCommit) });
    if (skip) { results.push({ appId: app.id, outcome: skip }); continue; }
    // A [skip deploy] commit never builds; a push the build filters (or the app's folder) say changed nothing
    // that matters keeps the branch's preview as it is, once it has one.
    const filtered = buildSkip({ files: pushFiles(payload), message: pushMessage(payload), filters: buildFiltersOf(app.routing), rootDirectory: app.buildMode === "auto" ? app.rootDirectory : "" });
    if (filtered === "skip_word") { results.push({ appId: app.id, outcome: "skipped_by_commit" }); continue; }
    if (current && filtered) { results.push({ appId: app.id, outcome: "unchanged" }); continue; }
    const server = app.previewServerId ? await prisma.hostingServer.findFirst({ where: { id: app.previewServerId, organizationId: app.organizationId, status: "active" }, select: { id: true } }) : null;
    if (!server) { results.push({ appId: app.id, outcome: "no_preview_server" }); continue; }
    const config: Array<[string, string]> = [...await devVariables(app, d.branch), ["V19_PREVIEW", "1"], ["V19_BRANCH", d.branch]];
    const preview = await prisma.hostingRollout.create({ data: {
      organizationId: app.organizationId, appId: app.id, serverId: server.id, repositoryFullName: app.repositoryFullName, slot, kind: "preview",
      pullRequestNumber: null, pullRequestTitle: d.title || null, branch: d.branch, commitSha: d.commitSha,
      buildMode: "dockerfile", dockerfilePath: rolloutDockerfile(app), image: buildImageTag(slot, d.commitSha), port: app.port, healthPath: app.healthPath, domains: branchDomainOf(chosen, d.branch) ? [branchDomainOf(chosen, d.branch) as string] : [], config,
    } });
    await retireBranchPreviews(app, slot).catch(() => undefined);
    await audit({ organizationId: app.organizationId, userId: null }, "hosting.branch_preview_started", app.id, `Push to ${d.branch} (${d.commitSha.slice(0, 12)}): building its branch preview of ${app.name}`, { branch: d.branch, commitSha: d.commitSha });
    await reportRolloutToGitHub(app.organizationId, preview.id);
    results.push({ appId: app.id, outcome: "building" });
  }
  return results;
}

/** Keeps at most 10 live branch previews per app: the branches pushed to longest ago go first. */
async function retireBranchPreviews(app: { id: string; organizationId: string; name: string }, keepSlot: string) {
  const rows = await prisma.hostingRollout.findMany({ where: { appId: app.id, organizationId: app.organizationId, kind: "preview", pullRequestNumber: null, removedAt: null }, orderBy: { createdAt: "desc" }, take: 200, select: { slot: true, createdAt: true } });
  const newest = new Map<string, Date>();
  for (const r of rows) if (!newest.has(r.slot)) newest.set(r.slot, r.createdAt);
  const retire = branchSlotsToRetire([...newest.entries()].map(([slot, lastPushAt]) => ({ slot, lastPushAt })), keepSlot);
  if (!retire.length) return;
  const now = new Date();
  await prisma.hostingRollout.updateMany({ where: { appId: app.id, organizationId: app.organizationId, kind: "preview", pullRequestNumber: null, slot: { in: retire }, removedAt: null }, data: { removedAt: now, status: "removed", finishedAt: now } });
  await audit({ organizationId: app.organizationId, userId: null }, "hosting.branch_preview_removed", app.id, `Removed ${retire.length} branch preview${retire.length === 1 ? "" : "s"} of ${app.name}: at most 10 stay live`, { slots: retire });
}

