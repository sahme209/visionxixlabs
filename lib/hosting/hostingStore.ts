import "server-only";
/**
 * V19 Hosting IO boundary: composes lib/hosting/hostingKernel.ts and hostingPlatform.ts with Prisma.
 * Agent calls are authenticated with the server's own credential (only its hash is stored).
 */
import { effectiveAppVariables } from "@/lib/hosting/hostingSharedVariablesStore";
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { prisma } from "@/lib/db";
import { AUTO_DOCKERFILE, autoBuildContext } from "@/lib/hosting/zeroConfig";
import { agentRouting, automationAccessOf, routingOf } from "@/lib/hosting/hostingRouting";
import { preDeployFor, preDeployOf } from "@/lib/hosting/hostingPreDeploy";
import { autoscaleServer } from "@/lib/hosting/hostingAutoscaleStore";
import { applyOffsiteReports, offsiteUploadsFor, type OffsiteReport } from "@/lib/hosting/hostingOffsiteStore";
import { diskFor, diskOf, disksToRemove, instancesWithDisk } from "@/lib/hosting/hostingDisk";
import { networkFor, privateHost, serverNetworks } from "@/lib/hosting/hostingNetwork";
import { isWorkerRelease, workerOf } from "@/lib/hosting/hostingWorker";
import { applyDiskReports, desiredDiskBackups } from "@/lib/hosting/hostingDiskBackupStore";
import type { DiskReport } from "@/lib/hosting/hostingDiskBackups";
import { memberAccessKey, memberAccessSecret, memberSignInOf } from "@/lib/hosting/hostingMemberAccess";
import { alertOnEvent, alertOnFailedDeploy, alertOnJobRun, alertOnLiveDeploy, alertOnServerDisk, alertOnTraffic } from "@/lib/hosting/hostingAlertsStore";
import { parseStorage } from "@/lib/hosting/hostingStorage";
import { checkReleaseRegressions } from "@/lib/hosting/hostingReleaseHealthStore";
import { checkUsageLimits } from "@/lib/hosting/hostingUsageLimitsStore";
import { reportRolloutToGitHub } from "@/lib/hosting/hostingGitHubStore";
import { forwardLogs } from "@/lib/hosting/hostingLogDrainStore";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { announceDeploymentOutcome } from "@/lib/releaseops/deploymentOutcomeEvents";
import { recordFailedDeploymentIncident, type FailedDeploymentIncidentRepo } from "@/lib/releaseops/failedDeploymentIncident";
import { pickSecrets, secretContext } from "@/lib/releaseops/releaseSecrets";
import { recordSecretUses } from "@/lib/secrets/secretsStore";
import { decryptSecretValue } from "@/lib/security/customerKeyServer";
import { resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { canMove, cleanFacts, configPairs, desiredState, executionOutcome, hashToken, isStalledRollout, ROLLOUT_IN_FLIGHT, ROLLOUT_SERVER_QUIET_MS, ROLLOUT_STALL_MS, ROLLOUT_STALLED_REASON, redactLogTail, redactRuntimeLine, newServerCredential, tokenShapeOk, type RolloutReport, type RolloutRow, type RolloutStatus, type ServerFacts } from "@/lib/hosting/hostingKernel";
import { buildImageTag, defaultHost, MAX_LOG_CHUNKS_PER_ROLLOUT, METRIC_RETENTION_MS, secretEnvKey, type LogBatch, type MetricsSample, type RouteStatus } from "@/lib/hosting/hostingPlatform";
import { listTar, stripTopDirectory } from "@/lib/hosting/tarStrip";
import { dropUploadArchive, uploadArchive } from "@/lib/hosting/hostingUploadsStore";
import { applyDatabaseReports, databaseEnvLoader, desiredDatabases } from "@/lib/hosting/hostingDatabasesStore";
import { storeAnalytics } from "@/lib/hosting/hostingAnalyticsStore";
import { canaryWentLive, promoteOrphan, recordCanaryTraffic, retireCanary, tendCanaries, type CanaryRow } from "@/lib/hosting/hostingCanaryStore";
import { canaryPercent } from "@/lib/hosting/hostingCanary";
import { RELEASE_ADDRESS_HOURS } from "@/lib/hosting/hostingReleaseAddress";
import { BRANCH_PREVIEW_IDLE_DAYS, idleBranchSlots } from "@/lib/hosting/hostingBranchPreviews";
import type { AnalyticsSample } from "@/lib/hosting/hostingAnalytics";
import type { DatabaseReport } from "@/lib/hosting/hostingDatabases";
import { fingerprint as errorFingerprint, groupErrorLines } from "@/lib/hosting/hostingErrorGroups";
import { pruneErrorGroups, recordErrorGroups } from "@/lib/hosting/hostingErrorGroupStore";
import { jobsOf, limitsLabel, mergeConfig, REQUEST_LOG_RETENTION_MS, RUNTIME_LOG_RETENTION_MS, TRAFFIC_RETENTION_MS, variablesOf, type JobResult, type RuntimeEvent, type SlotTraffic } from "@/lib/hosting/hostingOps";
import { dayStart, USAGE_RETENTION_DAYS } from "@/lib/hosting/hostingUsage";
import { cancelEffect, cancelledAmong, cancelReason, cancelRefusal, type CancelRefusal } from "@/lib/hosting/hostingCancel";

export type HostingServerRow = NonNullable<Awaited<ReturnType<typeof prisma.hostingServer.findUnique>>>;

/** The active server whose credential is in the Authorization header, or null. */
export async function authenticateAgent(request: Request): Promise<HostingServerRow | null> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!tokenShapeOk(token, "server")) return null;
  const server = await prisma.hostingServer.findUnique({ where: { credentialHash: hashToken(token) } }).catch(() => null);
  return server && server.status === "active" ? server : null;
}

/** Trade a one-time enrollment token for the agent's credential. The token works once, within its hour. */
export async function enrollServer(token: string, facts: unknown, now = new Date()): Promise<{ ok: true; serverId: string; credential: string } | { ok: false; error: "enrollment_invalid" | "hosting_unavailable" }> {
  if (!tokenShapeOk(token, "enrollment")) return { ok: false, error: "enrollment_invalid" };
  const credential = newServerCredential();
  try {
    const server = await prisma.hostingServer.findUnique({ where: { enrollmentTokenHash: hashToken(token) } });
    if (!server || server.status !== "pending" || !server.enrollmentExpiresAt || server.enrollmentExpiresAt.getTime() < now.getTime()) return { ok: false, error: "enrollment_invalid" };
    const updated = await prisma.hostingServer.updateMany({
      where: { id: server.id, status: "pending", enrollmentTokenHash: server.enrollmentTokenHash },
      data: { status: "active", enrollmentTokenHash: null, enrollmentExpiresAt: null, credentialHash: hashToken(credential), facts: cleanFacts(facts) as object, lastSeenAt: now },
    });
    if (updated.count !== 1) return { ok: false, error: "enrollment_invalid" };
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: server.organizationId, kind: "hosting.server_enrolled", subjectKind: "hosting_server", subjectId: server.id, summary: `Hosting server ${server.name} connected its agent`, actorUserId: null }).catch(() => undefined);
    return { ok: true, serverId: server.id, credential };
  } catch {
    return { ok: false, error: "hosting_unavailable" };
  }
}

async function finishExecution(organizationId: string, executionId: string | null, status: RolloutStatus, reason: string | null, builtImageId?: string | null): Promise<void> {
  if (!executionId) return;
  const outcome = executionOutcome(status);
  const execution = await prisma.deploymentExecution.findFirst({ where: { id: executionId, organizationId } });
  if (!execution || execution.status === "completed") return;
  const now = new Date();
  // A server build pins the exact bytes from here on: promotions and rollbacks on the same server reuse them.
  const digest = builtImageId && !execution.artifactDigest ? { artifactDigest: builtImageId } : {};
  const moved = await prisma.deploymentExecution.updateMany({
    where: { id: executionId, organizationId, status: execution.status },
    data: { status: outcome.status, conclusion: outcome.conclusion, lastObservedAt: now, ...digest, ...(outcome.status === "completed" ? { completedAt: now } : {}) },
  });
  if (moved.count !== 1 || outcome.status !== "completed") return;
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId, kind: "release.deploy_completed", subjectKind: "deployment_execution", subjectId: executionId,
    outcome: outcome.conclusion === "success" ? "ok" : "error",
    summary: status === "healthy" ? "The hosting server started the new version and its health check passed." : status === "superseded" ? "A newer deploy of the same app replaced this one before it started." : status === "cancelled" ? `This deploy was cancelled before it went live${reason ? ` (${reason})` : ""}. The previous version keeps serving.` : `The hosting server could not start the new version${reason ? `: ${reason}` : ""}. The previous version keeps serving.`,
    actorUserId: null,
    detailJson: { repositoryFullName: execution.repositoryFullName, environmentId: execution.environmentId, hosted: true, ...(builtImageId ? { builtImageId } : {}) },
  }).catch(() => undefined);
  await announceDeploymentOutcome(execution, outcome.conclusion).catch(() => undefined);
  if (status === "failed") await recordFailedDeploymentIncident(prisma as unknown as FailedDeploymentIncidentRepo, { execution, conclusion: "failure", rollback: "not_started", workflowUrl: null }).catch(() => undefined);
}

const FIREWALL_HIT_RETENTION_MS = 7 * 86_400_000;
const ROLLOUT_SELECT = { id: true, slot: true, image: true, commitSha: true, port: true, healthPath: true, domains: true, config: true, status: true, createdAt: true, executionId: true, organizationId: true, buildMode: true, dockerfilePath: true, builtImageId: true, kind: true, logsWatchedUntil: true, environmentId: true, appId: true, removedAt: true, serverId: true, branch: true,
  canaryState: true, canarySteps: true, canaryStep: true, canaryStepAt: true, canaryStepMinutes: true, canaryAutoRollback: true, canaryStats: true } as const;

/**
 * The secrets an app receives in one environment, decrypted for the agent only. Previews get none. V19 Secrets
 * records which version this rollout received (once per rollout), so a release shows the secrets it ran with.
 */
async function secretsFor(organizationId: string, rollout: { id: string; slot: string; appId: string | null; environmentId: string | null }): Promise<Array<[string, string]>> {
  const { appId, environmentId } = rollout;
  if (!appId || !environmentId) return [];
  const app = await prisma.hostingApp.findFirst({ where: { id: appId, organizationId }, select: { secretNames: true } });
  if (!app || app.secretNames.length === 0) return [];
  const rows = await prisma.releaseSecret.findMany({ where: { organizationId, name: { in: app.secretNames }, environmentId: { in: [environmentId, ""] } }, select: { id: true, name: true, environmentId: true, ciphertext: true, version: true, fingerprint: true } });
  const out: Array<[string, string]> = [];
  const read: typeof rows = [];
  for (const [name, row] of pickSecrets(rows, environmentId)) {
    try { out.push([secretEnvKey(name), await decryptSecretValue(organizationId, row.ciphertext, secretContext(organizationId, name, row.environmentId))]); read.push(row); } catch { /* a value that can't be decrypted is skipped */ }
  }
  if (out.length) await prisma.releaseSecret.updateMany({ where: { id: { in: read.map((r) => r.id) } }, data: { lastReadAt: new Date() } }).catch(() => undefined);
  await recordSecretUses(organizationId, read, { kind: "hosting", key: `${appId}:${environmentId}`, id: rollout.id, label: `Hosting app ${rollout.slot}` }).catch(() => 0);
  return out;
}

/**
 * Every 15 minutes (pipeline watchdog): a deploy waiting on a hosting server that went silent
 * would otherwise stay "in progress" for ever, holding its deployment record open. Rollouts in
 * flight for over an hour on a server silent for over 30 minutes are closed as failed, their
 * deployment completes as a failure (audited and announced as usual), and release deploys raise
 * the usual failed-deploy alert. Nothing is re-run; each rollout is closed on its own.
 */
export async function failStalledRollouts(now = new Date()): Promise<{ failed: number }> {
  const quiet = await prisma.hostingServer.findMany({
    where: { OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: new Date(now.getTime() - ROLLOUT_SERVER_QUIET_MS) } }] },
    select: { id: true, lastSeenAt: true },
    take: 500,
  });
  if (!quiet.length) return { failed: 0 };
  const lastSeen = new Map(quiet.map((s) => [s.id, s.lastSeenAt]));
  const rows = await prisma.hostingRollout.findMany({
    where: { serverId: { in: [...lastSeen.keys()] }, status: { in: [...ROLLOUT_IN_FLIGHT] }, updatedAt: { lt: new Date(now.getTime() - ROLLOUT_STALL_MS) } },
    select: { id: true, organizationId: true, serverId: true, slot: true, kind: true, commitSha: true, status: true, executionId: true, builtImageId: true, updatedAt: true },
    orderBy: { updatedAt: "asc" },
    take: 100,
  });
  const results = await Promise.allSettled(rows.filter((row) => isStalledRollout(row, lastSeen.get(row.serverId) ?? null, now)).map(async (row) => {
    const moved = await prisma.hostingRollout.updateMany({ where: { id: row.id, status: row.status }, data: { status: "failed", reason: ROLLOUT_STALLED_REASON, finishedAt: now } });
    if (moved.count !== 1) return false;
    await finishExecution(row.organizationId, row.executionId, "failed", ROLLOUT_STALLED_REASON, row.builtImageId).catch(() => undefined);
    if (row.kind === "release") await alertOnFailedDeploy(row.organizationId, row.serverId, row.slot, row.commitSha, ROLLOUT_STALLED_REASON, now, row.id);
    await reportRolloutToGitHub(row.organizationId, row.id, now).catch(() => undefined);
    return true;
  }));
  return { failed: results.filter((r) => r.status === "fulfilled" && r.value).length };
}

/** What this server should run, per slot, which preview slots to remove, and how soon to ask again. */
export async function readDesiredState(server: HostingServerRow, now = new Date()) {
  // A release's own address stops after its running time (opening it again brings it back at the same address).
  await prisma.hostingRollout.updateMany({ where: { serverId: server.id, organizationId: server.organizationId, kind: "snapshot", removedAt: null, createdAt: { lte: new Date(now.getTime() - RELEASE_ADDRESS_HOURS * 3_600_000) } }, data: { removedAt: now, status: "removed", finishedAt: now } }).catch(() => undefined);
  // A branch preview nobody pushed to for two weeks stops.
  await expireIdleBranchPreviews(server, now).catch(() => undefined);
  const [targets, previewRows] = await Promise.all([
    prisma.hostingTarget.findMany({ where: { serverId: server.id, organizationId: server.organizationId }, select: { id: true, slot: true, appId: true, environmentId: true, instances: true, cpuLimit: true, memoryLimitMb: true, runJobs: true, autoscale: true, autoscaledAt: true } }),
    prisma.hostingRollout.findMany({ where: { serverId: server.id, organizationId: server.organizationId, kind: { in: ["preview", "upload", "snapshot"] }, createdAt: { gt: new Date(now.getTime() - 30 * 86_400_000) } }, select: { slot: true, removedAt: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 500 }),
  ]);
  // A preview, folder-deploy or release-address slot is live while its newest rollout was not removed; removed ones are cleaned off the server for 7 days.
  const newestPreview = new Map<string, { removedAt: Date | null }>();
  for (const r of previewRows) if (!newestPreview.has(r.slot)) newestPreview.set(r.slot, { removedAt: r.removedAt });
  const livePreviewSlots = [...newestPreview.entries()].filter(([, v]) => !v.removedAt).map(([slot]) => slot);
  const remove = [...newestPreview.entries()].filter(([, v]) => v.removedAt && now.getTime() - v.removedAt.getTime() < 7 * 86_400_000).map(([slot]) => slot);
  const slots = [...new Set([...targets.map((t) => t.slot), ...livePreviewSlots])];
  const rows = slots.length ? await prisma.hostingRollout.findMany({ where: { serverId: server.id, organizationId: server.organizationId, slot: { in: slots }, status: { not: "removed" } }, orderBy: { createdAt: "desc" }, take: 500, select: ROLLOUT_SELECT }) : [];
  // Gradual rollouts first: steps that ran their time move on, finished ones promote, worse ones roll back.
  await tendCanaries(rows as unknown as CanaryRow[], now).catch(() => undefined);
  const state = desiredState(rows as unknown as RolloutRow[]);
  for (const slot of state) {
    for (const id of slot.retiredCanaries) {
      const row = rows.find((r) => r.id === id);
      if (row) await retireCanary(row as unknown as CanaryRow, now).catch(() => undefined);
    }
    if (slot.orphanCanary) {
      const row = rows.find((r) => r.id === slot.orphanCanary);
      if (row) await promoteOrphan(row as unknown as CanaryRow, now).catch(() => undefined);
    }
    for (const id of slot.superseded) {
      const row = rows.find((r) => r.id === id);
      if (!row) continue;
      const moved = await prisma.hostingRollout.updateMany({ where: { id, serverId: server.id, status: row.status }, data: { status: "superseded", finishedAt: now, reason: "A newer deploy of this app replaced it before it started." } }).catch(() => ({ count: 0 }));
      if (moved.count === 1) await finishExecution(server.organizationId, row.executionId, "superseded", null).catch(() => undefined);
    }
  }
  const publicIp = cleanFacts(server.facts).publicIp;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const targetBySlot = new Map(targets.map((t) => [t.slot, t]));
  const jobAppIds = [...new Set(targets.filter((t) => t.runJobs && t.appId).map((t) => t.appId as string))];
  const [jobApps, jobRequests] = await Promise.all([
    jobAppIds.length ? prisma.hostingApp.findMany({ where: { id: { in: jobAppIds }, organizationId: server.organizationId }, select: { id: true, jobs: true } }) : Promise.resolve([]),
    prisma.hostingJobRun.findMany({ where: { serverId: server.id, organizationId: server.organizationId, status: "requested" }, select: { id: true, slot: true, name: true, command: true, trigger: true }, take: 50 }),
  ]);
  const jobsByApp = new Map(jobApps.map((a) => [a.id, jobsOf(a.jobs)]));
  // Routing (redirects, headers, password protection) follows the app's current settings without a redeploy.
  const routedAppIds = [...new Set(rows.map((r) => r.appId).filter((id): id is string => Boolean(id)))];
  const envIds = [...new Set(rows.map((r) => r.environmentId).filter((id): id is string => Boolean(id)))];
  const [routedApps, envTiers] = await Promise.all([
    routedAppIds.length ? prisma.hostingApp.findMany({ where: { id: { in: routedAppIds }, organizationId: server.organizationId }, select: { id: true, slug: true, routing: true, previewPasswordHash: true, buildCacheGeneration: true } }) : Promise.resolve([]),
    envIds.length ? prisma.environment.findMany({ where: { id: { in: envIds }, organizationId: server.organizationId }, select: { id: true, tier: true } }) : Promise.resolve([]),
  ]);
  // Sign in with V19: the app's key for its current version (a missing secret sends `key: null`, so nobody gets in).
  const accessSecret = memberAccessSecret();
  const memberFor = (a: { id: string; routing: unknown }) => {
    const m = memberSignInOf(a.routing);
    return m ? { appId: a.id, version: m.version, key: accessSecret ? memberAccessKey(accessSecret, a.id, m.version) : null } : null;
  };
  const routingByApp = new Map(routedApps.map((a) => [a.id, { rules: routingOf(a.routing), hash: a.previewPasswordHash, automation: automationAccessOf(a.routing)?.hash ?? null, member: memberFor(a) }]));
  const cacheGenerationByApp = new Map(routedApps.map((a) => [a.id, a.buildCacheGeneration]));
  // The pre-deploy command follows the app's current setting; only a release about to start receives it.
  const preDeployByApp = new Map(routedApps.map((a) => [a.id, preDeployOf(a.routing)]));
  // The persistent disk: mounted into releases (and their pre-deploy command and jobs) of the slot's own volume.
  const diskByApp = new Map(routedApps.map((a) => [a.id, diskOf(a.routing)]));
  // Autoscaling: a release with autoscale on moves its copy count from its own load; never during a deploy or with a disk.
  {
    const busySlots = new Set(state.filter((x) => x.next || x.canary).map((x) => x.slot));
    const diskApps = new Set([...diskByApp.entries()].filter(([, d]) => d).map(([id]) => id));
    const scaled = await autoscaleServer(server, targets, { busySlots, diskApps }, now).catch(() => new Map<string, number>());
    for (const t of targets) { const n = scaled.get(t.id); if (n !== undefined) t.instances = n; }
  }
  // Background workers: releases run without any address or routing, healthy once they keep running (agent 0.27.0).
  const workerByApp = new Map(routedApps.map((a) => [a.id, workerOf(a.routing)]));
  // Private networking: each environment its own network, previews their own; a release answers to <app>.internal there.
  const slugByApp = new Map(routedApps.map((a) => [a.id, a.slug]));
  const networkView = (row: { appId: string | null; kind: string; environmentId: string | null }) => {
    const network = networkFor(row.kind, row.environmentId);
    const host = network && row.kind === "release" && row.appId ? privateHost(slugByApp.get(row.appId) ?? "") : null;
    return { ...(network ? { network } : {}), ...(host ? { privateHost: host } : {}) };
  };
  const isWorker = (row: { appId: string | null; kind: string } | null) => Boolean(row?.appId && isWorkerRelease(workerByApp.get(row.appId) ?? null, row.kind));
  const removeDisks = disksToRemove(routedApps.map((a) => ({ routing: a.routing, slots: targets.filter((t) => t.appId === a.id).map((t) => t.slot) })), now);
  const tierById = new Map(envTiers.map((e) => [e.id, e.tier]));
  const routingFor = (row: { appId: string | null; kind: string; environmentId: string | null }, domains: string[]) => {
    const app = row.appId ? routingByApp.get(row.appId) : undefined;
    return app ? agentRouting(app.rules, app.hash, row.kind, row.environmentId ? (tierById.get(row.environmentId) ?? null) : null, domains, row.environmentId, app.automation, app.member) : { redirects: [], headers: [], basicAuth: null };
  };
  const [databaseEnv, dbState] = await Promise.all([databaseEnvLoader(server), desiredDatabases(server, now, targets).catch(() => ({ databases: [], removeDatabases: [] }))]);
  let fast = false;
  const view = async (r: RolloutRow | null, role: "current" | "next" | "canary") => {
    if (!r) return null;
    const row = byId.get(r.id)!;
    const watched = Boolean(row.logsWatchedUntil && row.logsWatchedUntil.getTime() > now.getTime());
    if (watched || role === "next") fast = true;
    const worker = isWorker(row);
    const host = worker ? null : defaultHost(r.slot, publicIp);
    const needsBuild = row.buildMode === "dockerfile" && !row.builtImageId;
    return {
      rolloutId: r.id, kind: row.kind, commitSha: r.commitSha, port: r.port, healthPath: r.healthPath,
      // Automatic builds carry v19.json's deploy settings in the image; only they may steer a deploy (agent 0.25.0).
      ...(row.buildMode === "dockerfile" && row.dockerfilePath === AUTO_DOCKERFILE ? { repoConfig: true } : {}),
      image: row.builtImageId ?? r.image,
      ...(needsBuild ? { build: { tag: buildImageTag(r.slot, r.commitSha), dockerfile: row.dockerfilePath ?? "Dockerfile", sourcePath: `/api/hosting/agent/source?rollout=${encodeURIComponent(r.id)}`, cacheGeneration: (row.appId ? cacheGenerationByApp.get(row.appId) : undefined) ?? 0 } } : {}),
      domains: worker ? [] : [...new Set([...(host ? [host] : []), ...r.domains])],
      ...(worker ? { worker: true } : {}),
      ...networkView(row),
      config: configPairs(r.config),
      secrets: [...await secretsFor(server.organizationId, { id: r.id, slot: r.slot, appId: row.appId, environmentId: row.environmentId }).catch(() => []), ...databaseEnv(row)],
      watchLogs: watched,
      routing: worker ? { redirects: [], headers: [], basicAuth: null } : routingFor(row, r.domains),
      ...scaleFor(r.slot, row.kind, row.appId),
      ...preDeployView(role, row),
      ...diskView(r.slot, row),
    };
  };
  const preDeployView = (role: "current" | "next" | "canary", row: { appId: string | null; kind: string }) => {
    const p = role === "next" && row.appId ? preDeployFor(preDeployByApp.get(row.appId) ?? null, row.kind) : null;
    return p ? { preDeploy: p } : {};
  };
  const diskView = (slot: string, row: { appId: string | null; kind: string }) => {
    const d = row.appId ? diskFor(diskByApp.get(row.appId) ?? null, slot, row.kind) : null;
    return d ? { disk: d } : {};
  };
  const hasDisk = (row: { appId: string | null; kind: string } | null) => Boolean(row?.appId && row.kind === "release" && diskByApp.get(row.appId));
  // Scaling applies to releases; a preview always runs one copy without limits. Jobs run only where asked.
  // With a persistent disk a release runs one copy, whatever was set.
  const scaleFor = (slot: string, kind: string, appId: string | null) => {
    const t = kind === "release" ? targetBySlot.get(slot) : undefined;
    const instances = instancesWithDisk(t?.instances ?? 1, kind === "release" && appId ? diskByApp.get(appId) ?? null : null);
    return { instances, limits: { cpu: t?.cpuLimit ?? null, memoryMb: t?.memoryLimitMb ?? null, label: limitsLabel(t?.cpuLimit ?? null, t?.memoryLimitMb ?? null) } };
  };
  const slotsView = [];
  for (const s of state) {
    const t = targetBySlot.get(s.slot);
    const jobs = t?.runJobs && t.appId ? jobsByApp.get(t.appId) ?? [] : [];
    const requested = jobRequests.filter((j) => j.slot === s.slot && (j.trigger === "one_off" ? Boolean(j.command) : jobs.some((d) => d.name === j.name))).map((j) => (j.trigger === "one_off" ? { runId: j.id, name: j.name, command: j.command } : { runId: j.id, name: j.name }));
    if (requested.length) fast = true;
    // A gradual rollout: the new version serves a share of traffic beside current (`canaryPercent`, 1-99).
    // A release waiting to roll out gradually starts at its first step, beside current; without a current, all at once.
    const canaryRow = s.canary ? byId.get(s.canary.id)! : null;
    const nextRow = s.next ? byId.get(s.next.id)! : null;
    const canary = canaryRow ? { ...(await view(s.canary, "canary"))!, canaryPercent: canaryPercent(canaryRow.canarySteps, canaryRow.canaryStep) } : null;
    const nextView = await view(s.next, "next");
    // Two versions can't share a persistent disk: with one, a release replaces the live version all at once.
    const next = nextView && nextRow?.canaryState === "running" && nextRow.canarySteps.length && s.current && !hasDisk(nextRow) && !isWorker(nextRow) ? { ...nextView, canaryPercent: canaryPercent(nextRow.canarySteps, 0) } : nextView;
    slotsView.push({ slot: s.slot, current: await view(s.current, "current"), canary, next, jobs, jobRequests: requested });
  }
  if (dbState.databases.some((d) => d.backup.token || d.restore) || dbState.removeDatabases.length) fast = true;
  // Backups of each environment's disk: the daily one once its hour passed, one asked for, a waiting restore.
  const diskBackups = await desiredDiskBackups(server, targets, diskByApp, now).catch(() => []);
  const networks = serverNetworks(targets.map((t) => t.environmentId), livePreviewSlots.length > 0 || rows.some((r) => r.kind !== "release"));
  // Off-server backups: the newest disk and database backups not yet in the workspace's own bucket.
  const offsiteUploads = await offsiteUploadsFor(server, undefined).catch(() => []);
  return { slots: slotsView, remove, networks, ...(removeDisks.length ? { removeDisks } : {}), ...(diskBackups.length ? { diskBackups } : {}), ...(offsiteUploads.length ? { offsiteUploads } : {}), ...dbState, pollSeconds: fast ? 3 : 15 };
}

async function storeLogs(server: HostingServerRow, batches: LogBatch[]): Promise<void> {
  if (!batches.length) return;
  const ids = [...new Set(batches.map((b) => b.rolloutId))];
  const owned = new Set((await prisma.hostingRollout.findMany({ where: { id: { in: ids }, serverId: server.id, organizationId: server.organizationId }, select: { id: true } })).map((r) => r.id));
  const data = batches.filter((b) => owned.has(b.rolloutId)).flatMap((b) => b.lines.map((text) => ({ organizationId: server.organizationId, rolloutId: b.rolloutId, stream: b.stream, text })));
  if (!data.length) return;
  for (const id of owned) {
    const count = await prisma.hostingLogChunk.count({ where: { rolloutId: id } });
    if (count > MAX_LOG_CHUNKS_PER_ROLLOUT) {
      const cutoff = await prisma.hostingLogChunk.findFirst({ where: { rolloutId: id }, orderBy: { id: "desc" }, skip: MAX_LOG_CHUNKS_PER_ROLLOUT - 1, select: { id: true } });
      if (cutoff) await prisma.hostingLogChunk.deleteMany({ where: { rolloutId: id, id: { lt: cutoff.id } } });
    }
  }
  await prisma.hostingLogChunk.createMany({ data });
}

async function storeMetrics(server: HostingServerRow, sample: MetricsSample, now: Date): Promise<void> {
  await prisma.hostingMetricSample.create({ data: { organizationId: server.organizationId, serverId: server.id, at: now, cpuPercent: sample.cpuPercent, memoryUsedMb: sample.memoryUsedMb, memoryTotalMb: sample.memoryTotalMb, diskUsedMb: sample.diskUsedMb, diskTotalMb: sample.diskTotalMb, apps: sample.apps } });
  if (now.getMinutes() % 10 === 0) await prisma.hostingMetricSample.deleteMany({ where: { serverId: server.id, at: { lt: new Date(now.getTime() - METRIC_RETENTION_MS) } } });
}

/** The slots this server really hosts, with their app, so reports about anything else are ignored. */
async function slotOwners(server: HostingServerRow, slots: string[]): Promise<Map<string, { appId: string | null }>> {
  const unique = [...new Set(slots)];
  const [targets, previews] = await Promise.all([
    prisma.hostingTarget.findMany({ where: { serverId: server.id, organizationId: server.organizationId, slot: { in: unique } }, select: { slot: true, appId: true } }),
    prisma.hostingRollout.findMany({ where: { serverId: server.id, organizationId: server.organizationId, slot: { in: unique }, kind: { in: ["preview", "upload", "snapshot"] } }, select: { slot: true, appId: true }, distinct: ["slot"] }),
  ]);
  return new Map([...previews, ...targets].map((r) => [r.slot, { appId: r.appId }]));
}

async function storeTraffic(server: HostingServerRow, traffic: SlotTraffic[], now: Date): Promise<void> {
  const owners = await slotOwners(server, traffic.map((t) => t.slot));
  const data = traffic.filter((t) => owners.has(t.slot)).map((t) => ({
    organizationId: server.organizationId, serverId: server.id, slot: t.slot, at: now, requests: t.requests, status2xx: t.status2xx, status3xx: t.status3xx, status4xx: t.status4xx, status5xx: t.status5xx,
    p50Ms: t.p50Ms, p95Ms: t.p95Ms, p99Ms: t.p99Ms, bytesOut: t.bytesOut, topPaths: t.topPaths as object[], probeOk: t.probeOk, probeMs: t.probeMs,
  }));
  if (data.length) await prisma.hostingSlotSample.createMany({ data });
  if (now.getMinutes() % 10 === 0) await prisma.hostingSlotSample.deleteMany({ where: { serverId: server.id, at: { lt: new Date(now.getTime() - TRAFFIC_RETENTION_MS) } } });
  await storeFirewallHits(server, traffic.filter((t) => owners.has(t.slot)), (slot) => owners.get(slot)?.appId ?? null, now).catch(() => undefined);
  await storeRequestLog(server, traffic.filter((t) => owners.has(t.slot)), now).catch(() => undefined);
  await storeRuntimeLog(server, traffic.filter((t) => owners.has(t.slot)), (slot) => owners.get(slot)?.appId ?? null, now).catch(() => undefined);
  await addUsageDays(server.organizationId, data.map((d) => ({ slot: d.slot, appId: owners.get(d.slot)?.appId ?? null, requests: d.requests, bytesOut: d.bytesOut, status4xx: d.status4xx, status5xx: d.status5xx })), now).catch(() => undefined);
}

/** Firewall rule hits this minute, per app, slot and rule. Kept 7 days; counts only, never who or what was asked. */
async function storeFirewallHits(server: HostingServerRow, traffic: SlotTraffic[], appOf: (slot: string) => string | null, now: Date): Promise<void> {
  const data = traffic.flatMap((t) => {
    const appId = appOf(t.slot);
    return appId && t.firewallHits ? Object.entries(t.firewallHits).map(([ruleId, count]) => ({ organizationId: server.organizationId, appId, slot: t.slot, ruleId, at: now, count })) : [];
  });
  if (data.length) await prisma.hostingFirewallHit.createMany({ data });
  if (now.getMinutes() % 10 === 7) await prisma.hostingFirewallHit.deleteMany({ where: { organizationId: server.organizationId, at: { lt: new Date(now.getTime() - FIREWALL_HIT_RETENTION_MS) } } });
}

/** The minute's request log lines. A time far from V19's own clock (a server clock gone wrong) is replaced by now. */
async function storeRequestLog(server: HostingServerRow, traffic: SlotTraffic[], now: Date): Promise<void> {
  const t = now.getTime();
  const data = traffic.flatMap((s) => (s.requestLog ?? []).map((l) => ({
    organizationId: server.organizationId, serverId: server.id, slot: s.slot, at: new Date(l.at > t - 10 * 60_000 && l.at < t + 2 * 60_000 ? l.at : t),
    method: l.method, path: l.path, status: l.status, ms: l.ms, bytes: l.bytes, kind: l.kind,
  })));
  if (data.length) await prisma.hostingRequestSample.createMany({ data });
  if (now.getMinutes() % 10 === 5) await prisma.hostingRequestSample.deleteMany({ where: { serverId: server.id, at: { lt: new Date(t - REQUEST_LOG_RETENTION_MS) } } });
}

/**
 * What each live version printed this minute. Lines keep Docker's timestamp unless the server clock is far off; a
 * line naming a release that isn't this server's on that slot is stored without one. Lines left out by the agent's
 * cap become one "dropped" marker so the log never looks complete when it isn't.
 */
async function storeRuntimeLog(server: HostingServerRow, traffic: SlotTraffic[], appOf: (slot: string) => string | null, now: Date): Promise<void> {
  const t = now.getTime();
  const logs = traffic.filter((s) => s.runtimeLog);
  if (logs.length) {
    const ids = [...new Set(logs.map((s) => s.runtimeLog!.rolloutId))];
    const owned = new Set((await prisma.hostingRollout.findMany({ where: { id: { in: ids }, serverId: server.id, organizationId: server.organizationId }, select: { id: true, slot: true } })).map((r) => `${r.slot}|${r.id}`));
    const data = logs.flatMap((s) => {
      const log = s.runtimeLog!;
      const rolloutId = owned.has(`${s.slot}|${log.rolloutId}`) ? log.rolloutId : null;
      const base = { organizationId: server.organizationId, serverId: server.id, slot: s.slot, rolloutId };
      const rows: Array<typeof base & { at: Date; level: string; text: string; copy: number; fingerprint: string | null }> = log.lines.map((l) => {
        const text = redactRuntimeLine(l.text);
        return { ...base, at: new Date(l.at > t - 10 * 60_000 && l.at < t + 2 * 60_000 ? l.at : t), level: l.level, text, copy: l.copy, fingerprint: l.level === "error" ? errorFingerprint(text) : null };
      });
      if (log.dropped > 0) rows.push({ ...base, at: now, level: "dropped", text: `${log.dropped.toLocaleString("en-US")} more line${log.dropped === 1 ? "" : "s"} this minute were left out (at most 60 a minute are kept, errors first)`, copy: 1, fingerprint: null });
      return rows;
    });
    if (data.length) await prisma.hostingRuntimeLog.createMany({ data });
    // Same error, different ids = one issue: count it, and alert when it is new or came back.
    const errors = data.filter((r) => r.level === "error" && r.fingerprint).map((r) => ({ slot: r.slot, text: r.text, at: r.at, rolloutId: r.rolloutId }));
    await recordErrorGroups(server.organizationId, server.id, appOf, groupErrorLines(errors), now).catch(() => undefined);
  }
  if (now.getMinutes() % 10 === 7) {
    await prisma.hostingRuntimeLog.deleteMany({ where: { serverId: server.id, at: { lt: new Date(t - RUNTIME_LOG_RETENTION_MS) } } });
    await pruneErrorGroups(server.organizationId, now).catch(() => undefined);
  }
}

/** Adds this minute's traffic to each slot's UTC day total, so usage outlives the 7 days of per-minute samples. */
async function addUsageDays(organizationId: string, rows: Array<{ slot: string; appId: string | null; requests: number; bytesOut: number; status4xx: number; status5xx: number }>, now: Date): Promise<void> {
  const day = new Date(dayStart(now.getTime()));
  for (const r of rows) {
    if (!r.requests && !r.bytesOut) continue;
    await prisma.hostingUsageDay.upsert({
      where: { organizationId_slot_day: { organizationId, slot: r.slot, day } },
      create: { organizationId, appId: r.appId, slot: r.slot, day, requests: r.requests, bytesOut: r.bytesOut, status4xx: r.status4xx, status5xx: r.status5xx },
      update: { appId: r.appId, requests: { increment: r.requests }, bytesOut: { increment: r.bytesOut }, status4xx: { increment: r.status4xx }, status5xx: { increment: r.status5xx } },
    });
  }
  if (now.getUTCHours() === 3 && now.getUTCMinutes() === 0) await prisma.hostingUsageDay.deleteMany({ where: { organizationId, day: { lt: new Date(day.getTime() - USAGE_RETENTION_DAYS * 86_400_000) } } });
}

const EVENT_SUMMARY: Record<RuntimeEvent["kind"], string> = {
  crashed: "crashed", out_of_memory: "ran out of memory", restarted: "was restarted", recovered: "recovered", down: "stopped answering its health path", up: "is answering again", scaled: "was scaled", limits_applied: "has new CPU and memory limits",
};
async function storeEvents(server: HostingServerRow, events: RuntimeEvent[], now: Date): Promise<void> {
  const owners = await slotOwners(server, events.map((e) => e.slot));
  for (const e of events) {
    const owner = owners.get(e.slot);
    if (!owner) continue;
    await prisma.hostingEvent.create({ data: { organizationId: server.organizationId, serverId: server.id, appId: owner.appId, slot: e.slot, rolloutId: e.rolloutId, kind: e.kind, detail: e.detail, at: now } });
    if (e.kind === "crashed" || e.kind === "out_of_memory") await alertOnEvent(server.organizationId, server.id, e.slot, e.kind, e.detail, now);
    if (e.kind === "crashed" || e.kind === "out_of_memory" || e.kind === "down") {
      await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: server.organizationId, kind: `hosting.app_${e.kind}`, subjectKind: "hosting_app", subjectId: owner.appId ?? e.slot, outcome: "error", summary: `${e.slot} on ${server.name} ${EVENT_SUMMARY[e.kind]}${e.detail ? `: ${e.detail}` : ""}`, actorUserId: null, detailJson: { slot: e.slot, serverId: server.id } }).catch(() => undefined);
    }
  }
}

async function storeJobResults(server: HostingServerRow, results: JobResult[], now: Date): Promise<void> {
  const owners = await slotOwners(server, results.map((r) => r.slot));
  for (const r of results) {
    const owner = owners.get(r.slot);
    if (!owner?.appId) continue;
    const data = { status: r.status, exitCode: r.exitCode, ...(r.logTail !== null ? { logTail: redactLogTail(r.logTail) } : {}), startedAt: r.startedAt ?? now, ...(r.status !== "running" ? { finishedAt: r.finishedAt ?? now } : {}) };
    // Alert only on the report that moves a run to its end, so each run is told once.
    let finished = false;
    if (r.runId) {
      const moved = await prisma.hostingJobRun.updateMany({ where: { id: r.runId, serverId: server.id, organizationId: server.organizationId, status: { in: ["requested", "running"] } }, data });
      finished = moved.count === 1;
    } else {
      // A scheduled run: the agent reports it once when it starts (no id yet) and once when it ends, by name and start time.
      const existing = r.startedAt ? await prisma.hostingJobRun.findFirst({ where: { serverId: server.id, slot: r.slot, name: r.name, trigger: "schedule", startedAt: r.startedAt }, select: { id: true } }) : null;
      if (existing) finished = (await prisma.hostingJobRun.updateMany({ where: { id: existing.id, status: "running" }, data })).count === 1;
      else { await prisma.hostingJobRun.create({ data: { organizationId: server.organizationId, serverId: server.id, appId: owner.appId, slot: r.slot, name: r.name, trigger: "schedule", ...data } }); finished = true; }
    }
    if (finished && (r.status === "failed" || r.status === "succeeded")) await alertOnJobRun(server.organizationId, server.id, r.slot, { name: r.name, status: r.status, exitCode: r.exitCode, trigger: r.runId ? "manual" : "schedule" }, now);
  }
}

/** Record what the agent did. Reports and logs for rollouts of other servers are ignored. */
export async function applyAgentReport(server: HostingServerRow, facts: ServerFacts | null, reports: RolloutReport[], extra: { logs?: LogBatch[]; metrics?: MetricsSample | null; routes?: RouteStatus[] | null; traffic?: SlotTraffic[]; events?: RuntimeEvent[]; jobs?: JobResult[]; analytics?: AnalyticsSample[]; databases?: DatabaseReport[]; disks?: DiskReport[]; offsite?: OffsiteReport[]; check?: string[] } = {}): Promise<{ applied: number; cancelled: string[] }> {
  const now = new Date();
  await prisma.hostingServer.update({ where: { id: server.id }, data: { lastSeenAt: now, ...(facts ? { facts: facts as object } : {}), ...(extra.routes ? { routeStatus: extra.routes as object[] } : {}) } }).catch(() => undefined);
  await storeLogs(server, extra.logs ?? []).catch(() => undefined);
  const drained = forwardLogs(server.organizationId, extra.logs ?? [], now);
  if (extra.metrics) {
    await storeMetrics(server, extra.metrics, now).catch(() => undefined);
    const storage = facts?.storage ?? parseStorage((server.facts as { storage?: unknown } | null)?.storage);
    await alertOnServerDisk(server.organizationId, { id: server.id, name: server.name }, { usedMb: extra.metrics.diskUsedMb, totalMb: extra.metrics.diskTotalMb }, storage);
  }
  if (extra.traffic?.length) {
    await storeTraffic(server, extra.traffic, now).catch(() => undefined);
    await recordCanaryTraffic(server.id, server.organizationId, extra.traffic, now).catch(() => undefined);
    await alertOnTraffic(server.organizationId, server.id, extra.traffic.map((t) => t.slot), now);
    await checkReleaseRegressions(server.organizationId, server.id, extra.traffic.map((t) => t.slot), now).catch(() => undefined);
    await checkUsageLimits(server.organizationId, server.id, extra.traffic.map((t) => t.slot), now).catch(() => undefined);
  }
  if (extra.events?.length) await storeEvents(server, extra.events, now).catch(() => undefined);
  if (extra.jobs?.length) await storeJobResults(server, extra.jobs, now).catch(() => undefined);
  if (extra.analytics?.length) {
    const owners = await slotOwners(server, extra.analytics.map((a) => a.slot)).catch(() => new Map());
    await storeAnalytics(server, extra.analytics, new Set(owners.keys()), now).catch(() => undefined);
  }
  if (extra.databases?.length) await applyDatabaseReports(server, extra.databases, now).catch(() => undefined);
  if (extra.disks?.length) await applyDiskReports(server, extra.disks, now).catch(() => undefined);
  if (extra.offsite?.length) await applyOffsiteReports(server, extra.offsite, now).catch(() => undefined);
  let applied = 0;
  const github: Promise<void>[] = [];
  for (const report of reports) {
    const row = await prisma.hostingRollout.findFirst({ where: { id: report.rolloutId, serverId: server.id, organizationId: server.organizationId } }).catch(() => null);
    if (!row) continue;
    // A build finished: remember the exact image even if the rollout later fails its health check.
    if (report.builtImageId && !row.builtImageId) await prisma.hostingRollout.updateMany({ where: { id: row.id }, data: { builtImageId: report.builtImageId, ...(report.buildStats ? { buildStats: report.buildStats as unknown as object } : {}) } }).catch(() => undefined);
    // v19.json's health check path for this commit (Automatic builds only), so probes and explanations use it.
    if (report.healthPath && report.healthPath !== row.healthPath && row.dockerfilePath === AUTO_DOCKERFILE && !["healthy", "failed", "superseded", "removed", "cancelled"].includes(row.status)) await prisma.hostingRollout.updateMany({ where: { id: row.id }, data: { healthPath: report.healthPath } }).catch(() => undefined);
    if (!canMove(row.status as RolloutStatus, report.status)) continue;
    const terminal = report.status === "healthy" || report.status === "failed";
    const moved = await prisma.hostingRollout.updateMany({
      where: { id: row.id, status: row.status },
      data: { status: report.status, ...(report.reason !== undefined ? { reason: report.reason } : {}), ...(report.logTail !== undefined ? { logTail: report.logTail } : {}), ...(row.startedAt ? {} : { startedAt: now }), ...(terminal ? { finishedAt: now } : {}) },
    }).catch(() => ({ count: 0 }));
    if (moved.count !== 1) continue;
    applied += 1;
    await finishExecution(server.organizationId, row.executionId, report.status, report.reason ?? null, report.builtImageId ?? row.builtImageId).catch(() => undefined);
    if (report.status === "healthy" && row.canaryState === "running") await canaryWentLive(row.id, row.slot, server.id, now).catch(() => undefined);
    // A gradual rollout is told when it is promoted (hostingCanaryStore), not when its first step starts.
    if (report.status === "healthy" && row.kind === "release" && row.canaryState !== "running") await alertOnLiveDeploy(server.organizationId, server.id, row.slot, row, false, now);
    if (report.status === "failed" && row.kind === "release") await alertOnFailedDeploy(server.organizationId, server.id, row.slot, row.commitSha, report.reason ?? null, now, row.id);
    if (report.status === "building" || terminal) github.push(reportRolloutToGitHub(server.organizationId, row.id, now));
    // A folder deployment's uploaded bytes are only needed until it is built.
    if (row.kind === "upload" && (terminal || report.builtImageId)) await dropUploadArchive(server.organizationId, row.id);
  }
  await Promise.allSettled([...github, drained]);
  // Rollouts a member cancelled: the agent stops them at its next step (agent 0.21.0 asks with `check` and with each report).
  const asked = [...new Set([...(extra.check ?? []), ...reports.map((r) => r.rolloutId)])].slice(0, 40);
  const askedRows = asked.length ? await prisma.hostingRollout.findMany({ where: { id: { in: asked }, serverId: server.id, organizationId: server.organizationId }, select: { id: true, status: true } }).catch(() => []) : [];
  return { applied, cancelled: cancelledAmong(asked, askedRows) };
}

export type CancelRolloutError = CancelRefusal | "rollout_not_found" | "rollout_changed";

/**
 * A member cancels a deploy that is still in progress (queued, building, downloading or starting). The rollout
 * becomes cancelled at once (terminal, so it is never sent again and a late report can't move it), its deployment
 * record completes as cancelled, a line goes into its deploy log, and it is audited as hosting.deploy_cancelled.
 */
export async function cancelRollout(ctx: { organizationId: string; userId: string }, appId: string, rolloutId: unknown, note?: unknown, now = new Date()): Promise<{ ok: true; status: "cancelled"; effect: string } | { ok: false; error: CancelRolloutError }> {
  const ID = /^[A-Za-z0-9_-]{1,64}$/;
  if (!ID.test(appId) || typeof rolloutId !== "string" || !ID.test(rolloutId)) return { ok: false, error: "rollout_not_found" };
  const row = await prisma.hostingRollout.findFirst({ where: { id: rolloutId, appId, organizationId: ctx.organizationId }, select: { id: true, status: true, kind: true, slot: true, commitSha: true, executionId: true, environmentId: true, serverId: true, builtImageId: true } });
  if (!row) return { ok: false, error: "rollout_not_found" };
  const refusal = cancelRefusal(row);
  if (refusal) return { ok: false, error: refusal };
  const user = await prisma.user.findFirst({ where: { id: ctx.userId }, select: { name: true } }).catch(() => null);
  const reason = cancelReason(user?.name ?? null, typeof note === "string" ? note : null);
  const moved = await prisma.hostingRollout.updateMany({ where: { id: row.id, organizationId: ctx.organizationId, status: row.status }, data: { status: "cancelled", reason, finishedAt: now } });
  if (moved.count !== 1) return { ok: false, error: "rollout_changed" };
  const effect = cancelEffect(row.status);
  await prisma.hostingLogChunk.create({ data: { organizationId: ctx.organizationId, rolloutId: row.id, stream: "deploy", text: `${reason} ${effect}` } }).catch(() => undefined);
  await finishExecution(ctx.organizationId, row.executionId, "cancelled", reason, row.builtImageId).catch(() => undefined);
  const [app, env] = await Promise.all([
    prisma.hostingApp.findFirst({ where: { id: appId, organizationId: ctx.organizationId }, select: { name: true } }).catch(() => null),
    row.environmentId ? prisma.environment.findFirst({ where: { id: row.environmentId, organizationId: ctx.organizationId }, select: { name: true } }).catch(() => null) : Promise.resolve(null),
  ]);
  const what = row.kind === "upload" ? "a folder upload" : `commit ${row.commitSha.slice(0, 7)}`;
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: ctx.organizationId, kind: "hosting.deploy_cancelled", subjectKind: "hosting_app", subjectId: appId, actorUserId: ctx.userId, outcome: "ok",
    summary: `${app?.name ?? "An app"}${env ? ` in ${env.name}` : ""}: cancelled the deploy of ${what} while it was ${row.status === "pending" ? "queued" : row.status}. ${effect}`,
    detailJson: { rolloutId: row.id, slot: row.slot, kind: row.kind, commitSha: row.commitSha, step: row.status, ...(row.executionId ? { executionId: row.executionId } : {}) },
  }).catch(() => undefined);
  return { ok: true, status: "cancelled", effect };
}

export interface HostedTargetLike { id: string; serverId: string; environmentId: string; repositoryFullName: string; slot: string; port: number; healthPath: string; domains: string[]; appId?: string | null; buildMode?: string; dockerfilePath?: string | null; canarySteps?: number[]; canaryStepMinutes?: number | null; canaryAutoRollback?: boolean }

/**
 * Called by a governed deploy or rollback after every gate passed and the execution was reserved:
 * moves the reservation to queued and records the rollout the agent will apply, in one transaction.
 * A "dockerfile" target without an image to reuse is built on the server from `commitSha` first.
 */
export async function startHostedRollout(input: {
  organizationId: string; executionId: string; target: HostedTargetLike;
  image: string; digest: string | null; commitSha: string; config: Array<[string, string]> | null; branch?: string | null; triggeredByUserId?: string | null;
  /** Rollbacks: run with exactly the variables the earlier healthy rollout of this commit ran with, when there is one. */
  restoreConfig?: boolean;
}): Promise<boolean> {
  const build = input.target.buildMode === "dockerfile" && !input.digest;
  let config = input.config;
  try {
    const earlier = input.restoreConfig ? await prisma.hostingRollout.findFirst({ where: { organizationId: input.organizationId, targetId: input.target.id, commitSha: input.commitSha, status: { in: ["healthy", "superseded"] }}, orderBy: { createdAt: "desc" }, select: { config: true } }) : null;
    if (earlier && Array.isArray(earlier.config)) config = configPairs(earlier.config);
    else if (input.target.appId) {
      // App variables (Hosting → Environment) apply on top of the environment's variables.
      const app = await prisma.hostingApp.findFirst({ where: { id: input.target.appId, organizationId: input.organizationId }, select: { variables: true } });
      const vars = app ? await effectiveAppVariables(input.organizationId, input.target.appId, app.variables) : {};
      if (Object.keys(vars).length) config = mergeConfig(config ?? [], vars, input.target.environmentId);
    }
  } catch { return false; }
  // Gradual rollout: only beside a live version, and never for a rollback (a rollback takes all traffic at once).
  let gradual = false;
  if (input.target.canarySteps?.length && !input.restoreConfig) {
    gradual = Boolean(await prisma.hostingRollout.findFirst({ where: { organizationId: input.organizationId, serverId: input.target.serverId, slot: input.target.slot, kind: "release", status: "healthy" }, select: { id: true } }).catch(() => null));
  }
  try {
    return await prisma.$transaction(async (tx) => {
      const moved = await tx.deploymentExecution.updateMany({ where: { id: input.executionId, organizationId: input.organizationId, status: "reserved" }, data: { status: "queued", deployMode: "hosted", ...(input.digest ? { artifactDigest: input.digest } : {}) } });
      if (moved.count !== 1) return false;
      await tx.hostingRollout.create({ data: {
        organizationId: input.organizationId, targetId: input.target.id, serverId: input.target.serverId, environmentId: input.target.environmentId,
        repositoryFullName: input.target.repositoryFullName, slot: input.target.slot, executionId: input.executionId,
        image: build ? buildImageTag(input.target.slot, input.commitSha) : input.image, commitSha: input.commitSha,
        appId: input.target.appId ?? null, kind: "release", branch: input.branch ?? null, triggeredByUserId: input.triggeredByUserId ?? null,
        buildMode: build ? "dockerfile" : "image", dockerfilePath: build ? (input.target.dockerfilePath ?? "Dockerfile") : null,
        port: input.target.port, healthPath: input.target.healthPath, domains: input.target.domains, ...(config ? { config } : {}),
        ...(gradual ? { canaryState: "running", canarySteps: input.target.canarySteps, canaryStepMinutes: input.target.canaryStepMinutes ?? null, canaryAutoRollback: input.target.canaryAutoRollback ?? true } : {}),
      } });
      return true;
    });
  } catch {
    return false;
  }
}

/**
 * The image a server-built ("dockerfile") deploy can reuse: the bytes built for the same commit on the same
 * server by an earlier successful rollout. Build once, run everywhere on that server.
 */
export async function reusableBuiltImage(organizationId: string, serverId: string, commitSha: string): Promise<string | null> {
  const row = await prisma.hostingRollout.findFirst({ where: { organizationId, serverId, commitSha, builtImageId: { not: null }, status: "healthy" }, orderBy: { createdAt: "desc" }, select: { builtImageId: true } });
  return row?.builtImageId ?? null;
}

/** The hosting target for a repository in an environment, or null. Throws when storage can't be read. */
export async function hostingTargetFor(organizationId: string, environmentId: string, repositoryFullName: string) {
  const row = await prisma.hostingTarget.findUnique({ where: { environmentId_repositoryFullName: { environmentId, repositoryFullName: repositoryFullName.toLowerCase() } } });
  if (!row || row.organizationId !== organizationId) return null;
  const server = await prisma.hostingServer.findUnique({ where: { id: row.serverId }, select: { status: true, organizationId: true } });
  return server && server.organizationId === organizationId ? { ...row, serverStatus: server.status } : null;
}

const MAX_SOURCE_BYTES = 200 * 1024 * 1024;

/**
 * The source archive a server builds from: the exact commit of a rollout waiting to be built on this server,
 * downloaded with the workspace's GitHub App token (which never leaves V19), top folder removed.
 */
export async function sourceArchiveFor(server: HostingServerRow, rolloutId: string): Promise<{ ok: true; tar: Buffer } | { ok: false; error: "rollout_not_found" | "not_a_build" | "github_not_connected" | "source_unavailable" | "source_too_large"; status: number }> {
  const row = await prisma.hostingRollout.findFirst({ where: { id: rolloutId, serverId: server.id, organizationId: server.organizationId }, select: { repositoryFullName: true, commitSha: true, buildMode: true, status: true, appId: true, dockerfilePath: true, port: true, kind: true } });
  if (!row) return { ok: false, error: "rollout_not_found", status: 404 };
  if (row.buildMode !== "dockerfile" || !["pending", "building"].includes(row.status)) return { ok: false, error: "not_a_build", status: 409 };
  // Local and test runs only: a fixed GitHub-style archive instead of GitHub. Never used in production.
  const fixture = process.env.NODE_ENV !== "production" ? process.env.V19_HOSTING_SOURCE_FIXTURE : undefined;
  let gz: Buffer;
  // A folder deployment builds exactly the uploaded folder (it has no top folder to remove).
  const uploaded = row.kind === "upload" ? await uploadArchive(server.organizationId, rolloutId) : null;
  if (row.kind === "upload" && !uploaded) return { ok: false, error: "source_unavailable", status: 410 };
  if (uploaded) {
    gz = uploaded;
  } else if (fixture) {
    gz = readFileSync(fixture);
  } else {
    const [owner, repo] = row.repositoryFullName.split("/");
    const token = await resolveTenantScopedToken(server.organizationId, { owner: owner!, repo: repo! }).catch(() => ({ ok: false as const, error: "github_token_unavailable" as const }));
    if (!token.ok) return { ok: false, error: "github_not_connected", status: 409 };
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/tarball/${row.commitSha}`, { headers: { Authorization: `Bearer ${token.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "v19-hosting" }, redirect: "follow", signal: AbortSignal.timeout(45_000) }).catch(() => null);
    if (!res || !res.ok) return { ok: false, error: "source_unavailable", status: 502 };
    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > MAX_SOURCE_BYTES) return { ok: false, error: "source_too_large", status: 413 };
    gz = Buffer.from(await res.arrayBuffer());
  }
  try {
    const unpacked = gunzipSync(gz, { maxOutputLength: MAX_SOURCE_BYTES });
    const tar = uploaded ? unpacked : stripTopDirectory(unpacked);
    if (row.dockerfilePath !== AUTO_DOCKERFILE) return { ok: true, tar };
    // Zero-config: V19 looks at the commit and adds the Dockerfile it builds with (the build log names what it found).
    const app = row.appId ? await prisma.hostingApp.findFirst({ where: { id: row.appId, organizationId: server.organizationId }, select: { rootDirectory: true, installCommand: true, buildCommand: true, startCommand: true } }) : null;
    // An uploaded folder is usually the app's own folder already; use the app's root folder only when the upload has it.
    const root = app?.rootDirectory ?? "";
    const rootDirectory = uploaded && root && !listTar(tar).some((n) => n.replace(/^\.\//, "").startsWith(`${root.replace(/^\/+|\/+$/g, "")}/`)) ? "" : root;
    return { ok: true, tar: autoBuildContext(tar, { rootDirectory, installCommand: app?.installCommand ?? null, buildCommand: app?.buildCommand ?? null, startCommand: app?.startCommand ?? null, port: row.port }).tar };
  } catch {
    return { ok: false, error: "source_too_large", status: 413 };
  }
}

/** Branch previews (previews without a pull request) whose newest push is older than two weeks are removed. */
async function expireIdleBranchPreviews(server: { id: string; organizationId: string }, now: Date) {
  const rows = await prisma.hostingRollout.findMany({ where: { serverId: server.id, organizationId: server.organizationId, kind: "preview", pullRequestNumber: null, removedAt: null }, orderBy: { createdAt: "desc" }, take: 200, select: { slot: true, createdAt: true } });
  const idle = idleBranchSlots(rows, now, BRANCH_PREVIEW_IDLE_DAYS);
  if (!idle.length) return;
  await prisma.hostingRollout.updateMany({ where: { serverId: server.id, organizationId: server.organizationId, kind: "preview", pullRequestNumber: null, slot: { in: idle }, removedAt: null }, data: { removedAt: now, status: "removed", finishedAt: now } });
}
