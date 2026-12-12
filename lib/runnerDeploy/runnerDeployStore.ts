import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { announceDeploymentOutcome } from "@/lib/releaseops/deploymentOutcomeEvents";
import { recordFailedDeploymentIncident, type FailedDeploymentIncidentRepo } from "@/lib/releaseops/failedDeploymentIncident";
import { redactSecrets } from "@/lib/ai/contextRedaction";
import { appendTail, CI_LEASE_MS, cleanStepReports, type CiPipeline } from "@/lib/ci/ciKernel";
import { ciGithubHeaders, ciGithubToken, type CiReport } from "@/lib/ci/ciJobs";
import { secretsForWorkload } from "@/lib/secrets/secretsStore";
import { secretEnvKey } from "@/lib/hosting/hostingPlatform";
import { mergeOutputs, validateOutputs } from "@/lib/releaseops/deploymentOutputs";
import {
  DEPLOY_PROCESS_PATH, firstFailedStep, outputsFromLog, isRunnerDeployJobId, pastRunnerDeployLimit, parseDeployProcess, readStoredPipeline, RUNNER_DEPLOY_FINAL, RUNNER_DEPLOY_QUEUE_EXPIRY_MS,
  runnerDeployExecutionOutcome, runnerDeployJobId, runnerDeployRowId, runnerDeploySummary, serverPipeline, type DeployProcessError, type RunnerDeployStatus,
} from "./runnerDeployKernel";
import { serverPlatform } from "./windowsSteps";
import { awaitsDecision, decisionRefusal, decisionRefusalMessage, decisionSentence, GUIDED_PAUSE_MS, pauseSentence, type DecisionRefusal, type GuidedDecision } from "./guidedFailure";
import { focusServer, parseRolloutWindow, ROLLOUT_HELD, ROLLOUT_MAX_SERVERS, ROLLOUT_STOPPED_REASON, rolloutBatches, rolloutOverallStatus, rolloutSentence, rolloutStep, rolloutWindowLabel, type RolloutWindow } from "./rolloutKernel";

/**
 * Governed deploys run by the V19 Runner, the I/O side. A job is created here only by a governed deploy or rollback
 * after every gate passed, claimed by the target's own server through the same four runner endpoints as a test job
 * (the runner needs no update), and closed here, which closes the deployment execution like a hosted deploy.
 */

const GITHUB = "https://api.github.com";
type Server = { id: string; organizationId: string; status: string; ciEnabled?: boolean; facts?: unknown };

const audit = (organizationId: string, actorUserId: string | null, kind: string, subjectId: string, summary: string, detailJson?: Record<string, unknown>, outcome?: "ok" | "error" | "blocked") =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "deployment_execution", subjectId, summary, actorUserId, ...(outcome ? { outcome } : {}), ...(detailJson ? { detailJson } : {}) }).catch(() => undefined);

/** Prisma's "table does not exist": the migration isn't applied yet, so there can be no runner deploy. */
const tableMissing = (error: unknown) => (error as { code?: string } | null)?.code === "P2021";

const takesDeploys = (server: Server) => server.status === "active" && server.ciEnabled === true;

/** The servers of a target, in rollout order: `serverIds` when set, else the one `serverId`. */
export function targetServerIds(row: { serverId: string; serverIds?: string[] | null }): string[] {
  const ids = row.serverIds?.length ? row.serverIds : [row.serverId];
  return [...new Set(ids)].slice(0, ROLLOUT_MAX_SERVERS);
}

/**
 * The V19 Runner deploy target for a repository in an environment, or null. Throws when storage can't be read,
 * except when the table doesn't exist yet (migration not applied): then no target can exist, and deploys to the
 * other targets must keep working. `serverReady` is true only when every server of the rollout is connected
 * with jobs on: a rollout that would stall half-way at an offline server is refused before anything runs.
 */
export async function runnerTargetFor(organizationId: string, environmentId: string, repositoryFullName: string) {
  const row = await prisma.runnerDeployTarget.findUnique({ where: { environmentId_repositoryFullName: { environmentId, repositoryFullName: repositoryFullName.toLowerCase() } } })
    .catch((error: unknown) => { if (tableMissing(error)) return null; throw error; });
  if (!row || row.organizationId !== organizationId) return null;
  const ids = targetServerIds(row);
  const found = await prisma.hostingServer.findMany({ where: { id: { in: ids }, organizationId }, select: { id: true, status: true, ciEnabled: true, name: true, facts: true } });
  const byId = new Map(found.map((server) => [server.id, server]));
  const servers = ids.flatMap((id) => { const server = byId.get(id); return server ? [{ id, name: server.name, ready: server.status === "active" && server.ciEnabled === true, platform: serverPlatform(server.facts) }] : []; });
  if (servers.length === 0) return null;
  const parsedWindow = parseRolloutWindow(row.rolloutWindow);
  const window: RolloutWindow = parsedWindow.ok ? parsedWindow.window : { kind: "count", size: 1 };
  const notReady = servers.filter((server) => !server.ready).map((server) => server.name);
  return {
    ...row, servers, window,
    /** The server's name, or "3 servers" for a rollout: used in sentences. */
    serverName: servers.length === 1 ? servers[0].name : `${servers.length} servers`,
    serverReady: notReady.length === 0 && servers.length === ids.length,
    notReady: servers.length === ids.length ? notReady : [...notReady, ...Array.from({ length: ids.length - servers.length }, () => "a removed server")],
    rolloutLabel: rolloutWindowLabel(window, servers.length),
  };
}
export type RunnerTarget = NonNullable<Awaited<ReturnType<typeof runnerTargetFor>>>;

/** `.v19/deploy.json` at an exact commit, read with the workspace's GitHub App token. */
export async function readDeployProcessAt(token: string, owner: string, name: string, sha: string, fetchImpl: typeof fetch = fetch): Promise<{ ok: true; pipeline: CiPipeline } | { ok: false; error: DeployProcessError }> {
  const res = await fetchImpl(`${GITHUB}/repos/${owner}/${name}/contents/${DEPLOY_PROCESS_PATH}?ref=${sha}`, { headers: { ...ciGithubHeaders(token), Accept: "application/vnd.github.raw+json" }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!res) return { ok: false, error: "deploy_process_unreadable" };
  if (res.status === 404) return parseDeployProcess(null);
  if (!res.ok) return { ok: false, error: "deploy_process_unreadable" };
  return parseDeployProcess(await res.text().catch(() => null) ?? "");
}

/**
 * Called by a governed deploy or rollback after every gate passed and the execution was reserved: moves the
 * reservation to queued and records one job per server, in one transaction. The first batch is queued at once;
 * later batches are held until every server before them succeeded. Returns the first server's job id.
 */
export async function startRunnerDeploy(input: {
  organizationId: string; executionId: string; target: { id: string; environmentId: string; servers: ReadonlyArray<{ id: string; name: string }>; window: RolloutWindow; onFailure?: string | null };
  owner: string; name: string; commitSha: string; pipeline: CiPipeline; skippedVariables: string[]; rollbackOf?: string | null; triggeredByUserId: string | null;
}, now = new Date()): Promise<string | null> {
  const batches = rolloutBatches(input.target.servers.slice(0, ROLLOUT_MAX_SERVERS), input.target.window);
  if (batches.length === 0) return null;
  const total = batches.reduce((n, batch) => n + batch.length, 0);
  try {
    return await prisma.$transaction(async (tx) => {
      const moved = await tx.deploymentExecution.updateMany({ where: { id: input.executionId, organizationId: input.organizationId, status: "reserved" }, data: { status: "queued", deployMode: "runner" } });
      if (moved.count !== 1) return null;
      let first: string | null = null;
      for (const [index, batch] of batches.entries()) {
        for (const server of batch) {
          const job = await tx.runnerDeployJob.create({ data: {
            organizationId: input.organizationId, executionId: input.executionId, targetId: input.target.id, serverId: server.id, environmentId: input.target.environmentId,
            batch: index, status: index === 0 ? "queued" : ROLLOUT_HELD, queuedAt: index === 0 ? now : null,
            owner: input.owner, name: input.name, commitSha: input.commitSha, pipeline: serverPipeline(input.pipeline, server, index, batches.length, total) as object, skippedVariables: input.skippedVariables.slice(0, 50),
            rollbackOf: input.rollbackOf ?? null, triggeredByUserId: input.triggeredByUserId, onFailure: input.target.onFailure === "ask" ? "ask" : null,
          } });
          first ??= runnerDeployJobId(job.id);
        }
      }
      return first;
    });
  } catch {
    return null;
  }
}

/** How many deploys wait for this server. */
export async function waitingRunnerDeploys(server: Server): Promise<number> {
  if (!takesDeploys(server)) return 0;
  return prisma.runnerDeployJob.count({ where: { organizationId: server.organizationId, serverId: server.id, status: "queued", cancelRequested: false } })
    .catch((error: unknown) => { if (tableMissing(error)) return 0; throw error; });
}

/**
 * A runner takes the oldest deploy waiting for its own server (deploys go before test jobs: a person waits).
 * Only then does it receive the V19 Secrets the process names, scoped to that environment, and the read is
 * recorded against the deployment execution, so the release record and rollback notes show which versions it used.
 */
export async function claimRunnerDeploy(server: Server, now = new Date()): Promise<{ jobId: string; commitSha: string; repository: string; pipeline: CiPipeline; secrets: Array<[string, string]> } | null> {
  if (!takesDeploys(server)) return null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const job = await prisma.runnerDeployJob.findFirst({ where: { organizationId: server.organizationId, serverId: server.id, status: "queued", cancelRequested: false }, orderBy: [{ queuedAt: "asc" }, { createdAt: "asc" }] })
      .catch((error: unknown) => { if (tableMissing(error)) return null; throw error; });
    if (!job) return null;
    const won = await prisma.runnerDeployJob.updateMany({ where: { id: job.id, status: "queued" }, data: { status: "running", claimedAt: now, leaseExpiresAt: new Date(now.getTime() + CI_LEASE_MS) } });
    if (won.count !== 1) continue;
    const parsed = readStoredPipeline(job.pipeline);
    if (!parsed.ok) {
      await finishRunnerDeploy(job.id, server.organizationId, { status: "failed", exitCode: null, reason: "pipeline_invalid" }, now);
      continue;
    }
    // A Windows process never runs in a Linux container, nor a Linux one in PowerShell: the server says which it is.
    if ((parsed.pipeline.os ?? "linux") !== serverPlatform(server.facts)) {
      await finishRunnerDeploy(job.id, server.organizationId, { status: "failed", exitCode: null, reason: "runner_platform_mismatch" }, now);
      continue;
    }
    await prisma.deploymentExecution.updateMany({ where: { id: job.executionId, organizationId: server.organizationId, status: "queued" }, data: { status: "in_progress", lastObservedAt: now } }).catch(() => undefined);
    const repository = `${job.owner}/${job.name}`;
    const secrets = parsed.pipeline.secrets?.length
      ? (await secretsForWorkload(server.organizationId, parsed.pipeline.secrets, job.environmentId, { kind: "deployment", key: `runner:${repository}:${job.environmentId}`, id: job.executionId, label: `Deploy of ${repository}` }, now).catch(() => ({ values: [] as Array<[string, string]> }))).values.map(([n, v]) => [secretEnvKey(n), v] as [string, string])
      : [];
    const where = parsed.pipeline.env.V19_SERVERS && parsed.pipeline.env.V19_SERVERS !== "1" ? ` on ${parsed.pipeline.env.V19_SERVER ?? "a server"} (batch ${parsed.pipeline.env.V19_BATCH ?? "?"})` : "";
    await audit(server.organizationId, null, "runner_deploy.started", job.executionId, `A V19 Runner started deploying ${repository}@${job.commitSha.slice(0, 12)}${where} (${parsed.pipeline.steps.length} step${parsed.pipeline.steps.length === 1 ? "" : "s"})`, { jobId: runnerDeployJobId(job.id), serverId: server.id, batch: job.batch, steps: parsed.pipeline.steps.map((s) => s.name), secrets: secrets.map(([k]) => k) });
    return { jobId: runnerDeployJobId(job.id), commitSha: job.commitSha, repository, pipeline: parsed.pipeline, secrets };
  }
  return null;
}

async function running(server: Server, jobId: string) {
  return prisma.runnerDeployJob.findFirst({ where: { id: runnerDeployRowId(jobId), organizationId: server.organizationId, serverId: server.id, status: "running" } });
}

/** GitHub's own short-lived download link for the exact commit of a running deploy. */
export async function runnerDeploySourceLink(server: Server, jobId: string, fetchImpl: typeof fetch = fetch): Promise<{ ok: true; url: string } | { ok: false; error: string; status: number }> {
  const job = await running(server, jobId);
  if (!job) return { ok: false, error: "job_not_found", status: 404 };
  const fixture = process.env.NODE_ENV !== "production" ? process.env.V19_CI_SOURCE_URL_FIXTURE : undefined;
  if (fixture) return { ok: true, url: fixture };
  const token = await ciGithubToken(server.organizationId, job.owner, job.name);
  if (!token) return { ok: false, error: "github_not_connected", status: 409 };
  const res = await fetchImpl(`${GITHUB}/repos/${job.owner}/${job.name}/tarball/${job.commitSha}`, { headers: ciGithubHeaders(token), redirect: "manual", signal: AbortSignal.timeout(15_000) }).catch(() => null);
  const location = res?.headers.get("location") ?? "";
  if (!res || res.status < 300 || res.status > 399 || !/^https:\/\/codeload\.github\.com\//.test(location)) return { ok: false, error: "source_unavailable", status: 502 };
  return { ok: true, url: location };
}

/** Progress from the runner. */
export async function reportRunnerDeploy(server: Server, jobId: string, report: CiReport, now = new Date()): Promise<{ ok: true; cancel: boolean } | { ok: false; error: string; status: number }> {
  const job = await running(server, jobId);
  if (!job) return { ok: false, error: "job_not_found", status: 404 };
  const parsed = readStoredPipeline(job.pipeline);
  const steps = parsed.ok && report.steps !== undefined ? cleanStepReports(report.steps, parsed.pipeline) : null;
  const log = typeof report.log === "string" ? report.log.slice(0, 1_000_000) : "";
  const progress = { ...(log ? { logTail: appendTail(job.logTail, log) } : {}), ...(steps ? { steps: steps as object[] } : {}) };
  if (log || report.done) await recordOutputs(server.organizationId, job.executionId, outputsFromLog(job.logTail, log, Boolean(report.done)));
  if (report.done) {
    const status = report.done.status;
    const finalStatus: RunnerDeployStatus = status === "succeeded" || status === "failed" || status === "timed_out" || status === "cancelled" ? status : "failed";
    const exitCode = typeof report.done.exitCode === "number" && Number.isInteger(report.done.exitCode) ? report.done.exitCode : null;
    const reason = typeof report.done.reason === "string" ? report.done.reason.slice(0, 200) : null;
    await prisma.runnerDeployJob.update({ where: { id: job.id }, data: progress });
    await finishRunnerDeploy(job.id, server.organizationId, { status: finalStatus, exitCode, reason: job.cancelRequested && finalStatus === "cancelled" ? "cancelled_by_person" : reason }, now);
    return { ok: true, cancel: false };
  }
  const limit = parsed.ok ? parsed.pipeline.timeoutMinutes : 60;
  if (pastRunnerDeployLimit(job.claimedAt, limit, now)) {
    await prisma.runnerDeployJob.update({ where: { id: job.id }, data: progress });
    await finishRunnerDeploy(job.id, server.organizationId, { status: "timed_out", exitCode: null, reason: "ran_past_its_time_limit" }, now);
    return { ok: true, cancel: true };
  }
  await prisma.runnerDeployJob.update({ where: { id: job.id }, data: { leaseExpiresAt: new Date(now.getTime() + CI_LEASE_MS), ...progress } });
  await prisma.deploymentExecution.updateMany({ where: { id: job.executionId, organizationId: server.organizationId, status: "in_progress" }, data: { lastObservedAt: now } }).catch(() => undefined);
  return { ok: true, cancel: job.cancelRequested };
}

/**
 * Output variables a step printed go onto the deployment execution, where the next stage (a deployment that
 * promotes from this one) and `/api/v1/deployments/{id}/outputs` read them. A value shaped like a credential is
 * left out and said in the audit log. Best-effort: outputs never decide a deploy.
 */
async function recordOutputs(organizationId: string, executionId: string, pairs: Array<[string, string]>): Promise<void> {
  if (!pairs.length) return;
  const accepted: Record<string, string> = {};
  const refused: string[] = [];
  for (const [name, value] of pairs) {
    const valid = validateOutputs({ [name]: value });
    if (valid.ok) Object.assign(accepted, valid.outputs); else refused.push(name);
  }
  try {
    if (Object.keys(accepted).length) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const row = await prisma.deploymentExecution.findFirst({ where: { id: executionId, organizationId }, select: { outputs: true, updatedAt: true } });
        if (!row) return;
        const merged = mergeOutputs(row.outputs, accepted);
        if (!merged.ok) { refused.push(...Object.keys(accepted)); break; }
        const written = await prisma.deploymentExecution.updateMany({ where: { id: executionId, organizationId, updatedAt: row.updatedAt }, data: { outputs: merged.outputs } });
        if (written.count === 1) break;
      }
    }
    await audit(organizationId, null, "deployment.outputs_recorded", executionId, `The deploy steps reported ${Object.keys(accepted).length} output(s)${Object.keys(accepted).length ? `: ${Object.keys(accepted).slice(0, 10).join(", ")}` : ""}${refused.length ? `. Left out (looks like a credential, or too many): ${refused.slice(0, 10).join(", ")}` : ""}`, { names: Object.keys(accepted), refused, source: "runner" }, refused.length ? "blocked" : "ok");
  } catch { /* best-effort */ }
}

/**
 * Ends one server's job once (true only when this call ended it), then moves the rollout on: the next batch is
 * released, untouched servers are cancelled when something went wrong, and the deployment execution is closed
 * once every server's job has ended.
 */
export async function finishRunnerDeploy(id: string, organizationId: string, outcome: { status: RunnerDeployStatus; exitCode: number | null; reason: string | null }, now = new Date()): Promise<boolean> {
  const job = await closeJob(id, organizationId, outcome, now);
  if (!job) return false;
  await settleRollout(organizationId, job.executionId, now);
  if (job.onFailure === "ask" && (outcome.status === "failed" || outcome.status === "timed_out")) {
    const closed = await prisma.runnerDeployJob.findFirst({ where: { id, organizationId }, select: { serverId: true, failedStep: true, status: true, reason: true, attempt: true, onFailure: true, decision: true } }).catch(() => null);
    if (closed && awaitsDecision({ id, ...closed })) {
      const names = await serverNames(organizationId, [closed.serverId]);
      await audit(organizationId, null, "runner_deploy.paused", job.executionId, pauseSentence(names.get(closed.serverId) ?? "a server", closed.failedStep, closed.status, closed.attempt), { jobId: runnerDeployJobId(id), failedStep: closed.failedStep, attempt: closed.attempt }, "error");
    }
  }
  return true;
}

const LOG_KEPT_PER_ATTEMPT = 4_000;

/**
 * A person answers a paused server (guided failure): retry it from the first step, go on without it, or stop.
 * Each answer is guarded on the job still waiting, so two people answering at once decide once.
 */
export async function decideRunnerDeploy(organizationId: string, jobId: string, decision: GuidedDecision, userId: string, now = new Date()): Promise<{ ok: true; sentence: string } | { ok: false; error: "job_not_found" | DecisionRefusal; message?: string }> {
  if (!isRunnerDeployJobId(jobId)) return { ok: false, error: "job_not_found" };
  const job = await prisma.runnerDeployJob.findFirst({ where: { id: runnerDeployRowId(jobId), organizationId } });
  if (!job) return { ok: false, error: "job_not_found" };
  const siblings = await prisma.runnerDeployJob.findMany({ where: { organizationId, executionId: job.executionId }, select: { id: true, status: true, reason: true, onFailure: true, decision: true, attempt: true } });
  const refusal = decisionRefusal(job, decision, siblings);
  if (refusal) return { ok: false, error: refusal, message: decisionRefusalMessage(refusal) };
  const guard = { id: job.id, status: job.status, decision: null, attempt: job.attempt };
  let moved: { count: number };
  if (decision === "retry") {
    const earlier = Array.isArray(job.attempts) ? job.attempts : [];
    const kept = { attempt: job.attempt, status: job.status, reason: job.reason, failedStep: job.failedStep, exitCode: job.exitCode, finishedAt: job.finishedAt?.toISOString() ?? null, log: (job.logTail ?? "").slice(-LOG_KEPT_PER_ATTEMPT), retriedByUserId: userId };
    moved = await prisma.runnerDeployJob.updateMany({ where: guard, data: {
      status: "queued", queuedAt: now, attempt: job.attempt + 1, attempts: [...earlier, kept] as object[],
      claimedAt: null, leaseExpiresAt: null, finishedAt: null, durationMs: null, exitCode: null, steps: [], logTail: null, reason: null, failedStep: null, cancelRequested: false,
    } });
  } else {
    moved = await prisma.runnerDeployJob.updateMany({ where: guard, data: { decision, decidedByUserId: userId, decidedAt: now } });
  }
  if (moved.count !== 1) return { ok: false, error: "not_waiting", message: decisionRefusalMessage("not_waiting") };
  const names = await serverNames(organizationId, [job.serverId]);
  const sentence = decisionSentence(decision, names.get(job.serverId) ?? "the server");
  await audit(organizationId, userId, `runner_deploy.${decision === "retry" ? "retried" : decision === "skip" ? "skipped" : "stopped"}`, job.executionId, sentence, { jobId, attempt: job.attempt, failedStep: job.failedStep });
  await settleRollout(organizationId, job.executionId, now);
  return { ok: true, sentence };
}

async function closeJob(id: string, organizationId: string, outcome: { status: RunnerDeployStatus; exitCode: number | null; reason: string | null }, now: Date) {
  const job = await prisma.runnerDeployJob.findFirst({ where: { id, organizationId } });
  if (!job || RUNNER_DEPLOY_FINAL.includes(job.status as RunnerDeployStatus)) return null;
  const parsed = readStoredPipeline(job.pipeline);
  const failedStep = parsed.ok && outcome.status !== "succeeded" ? firstFailedStep(parsed.pipeline, job.steps) : null;
  const durationMs = now.getTime() - (job.claimedAt ?? job.createdAt).getTime();
  const done = await prisma.runnerDeployJob.updateMany({ where: { id, status: job.status }, data: { status: outcome.status, exitCode: outcome.exitCode, reason: outcome.reason, failedStep, finishedAt: now, durationMs: job.claimedAt ? durationMs : null, leaseExpiresAt: null } });
  return done.count === 1 ? job : null;
}

/**
 * Moves one rollout on from its jobs as they are now (rules in rolloutKernel). Safe to run twice at once: each
 * change is guarded on the status it read, and the execution closes in one guarded update.
 */
export async function settleRollout(organizationId: string, executionId: string, now = new Date()): Promise<void> {
  for (let pass = 0; pass < 4; pass++) {
    const jobs = await prisma.runnerDeployJob.findMany({ where: { organizationId, executionId }, orderBy: [{ batch: "asc" }, { createdAt: "asc" }] });
    const step = rolloutStep(jobs);
    if (step.release.length) {
      await prisma.runnerDeployJob.updateMany({ where: { id: { in: step.release }, status: ROLLOUT_HELD }, data: { status: "queued", queuedAt: now } });
      const batch = jobs.find((job) => job.id === step.release[0])?.batch ?? 0;
      await audit(organizationId, null, "runner_deploy.batch_started", executionId, `Batch ${batch + 1} of the rollout is released to ${step.release.length} server${step.release.length === 1 ? "" : "s"}: every server before it succeeded.`, { jobIds: step.release.map(runnerDeployJobId), batch });
    }
    if (step.cancel.length) {
      for (const jobId of step.cancel) await closeJob(jobId, organizationId, { status: "cancelled", exitCode: null, reason: ROLLOUT_STOPPED_REASON }, now);
      continue; // read again: the close may now be due
    }
    if (step.close) await closeExecution(organizationId, executionId, jobs, step.close.status, step.close.cause, now);
    return;
  }
}

async function closeExecution(organizationId: string, executionId: string, jobs: Array<{ id: string; serverId: string; batch: number; status: string; reason: string | null; failedStep: string | null; exitCode: number | null; claimedAt: Date | null; createdAt: Date }>, status: RunnerDeployStatus, cause: { id: string; status: string; reason: string | null; failedStep: string | null } | null, now: Date): Promise<void> {
  const result = runnerDeployExecutionOutcome(status);
  const execution = await prisma.deploymentExecution.findFirst({ where: { id: executionId, organizationId } }).catch(() => null);
  if (!execution || execution.status === "completed") return;
  const moved = await prisma.deploymentExecution.updateMany({ where: { id: execution.id, organizationId, status: execution.status }, data: { status: result.status, conclusion: result.conclusion, lastObservedAt: now, completedAt: now } }).catch(() => ({ count: 0 }));
  if (moved.count !== 1) return;
  const causeJob = cause ? jobs.find((job) => job.id === cause.id) ?? null : null;
  const durationMs = now.getTime() - Math.min(...jobs.map((job) => job.createdAt.getTime()));
  let summary = runnerDeploySummary(status, cause?.reason ?? (status === "cancelled" ? "cancelled_by_person" : null), cause?.failedStep ?? null);
  if (jobs.length > 1) {
    const names = await serverNames(organizationId, jobs.map((job) => job.serverId));
    // Statuses as they are now: the jobs this pass cancelled are re-read so "Not touched" lists them.
    const latest = await prisma.runnerDeployJob.findMany({ where: { organizationId, executionId }, select: { id: true, serverId: true, batch: true, status: true, reason: true, failedStep: true, onFailure: true, decision: true } }).catch(() => jobs as Array<(typeof jobs)[number] & { onFailure?: string | null; decision?: string | null }>);
    summary = rolloutSentence(latest.map((job) => ({ jobId: job.id, serverId: job.serverId, serverName: names.get(job.serverId) ?? null, batch: job.batch, status: job.status, reason: job.reason, failedStep: job.failedStep, onFailure: job.onFailure, decision: job.decision })));
  }
  await audit(organizationId, null, "release.deploy_completed", execution.id, summary, {
    repositoryFullName: execution.repositoryFullName, environmentId: execution.environmentId, runner: true, status, durationMs,
    jobId: runnerDeployJobId((causeJob ?? jobs[0]).id), failedStep: cause?.failedStep ?? null, exitCode: causeJob?.exitCode ?? null,
    ...(jobs.length > 1 ? { servers: jobs.map((job) => ({ jobId: runnerDeployJobId(job.id), serverId: job.serverId, batch: job.batch })) } : {}),
  }, result.conclusion === "success" ? "ok" : "error");
  await announceDeploymentOutcome(execution, result.conclusion ?? "failure").catch(() => undefined);
  if (status === "failed" || status === "timed_out") await recordFailedDeploymentIncident(prisma as unknown as FailedDeploymentIncidentRepo, { execution, conclusion: "failure", rollback: "not_started", workflowUrl: null }).catch(() => undefined);
}

async function serverNames(organizationId: string, ids: string[]): Promise<Map<string, string>> {
  const rows = await prisma.hostingServer.findMany({ where: { id: { in: [...new Set(ids)] }, organizationId }, select: { id: true, name: true } }).catch(() => []);
  return new Map(rows.map((row) => [row.id, row.name]));
}

/**
 * 5-minute cron: a silent runner loses its deploy (the outcome is said to be not known, never a success);
 * a deploy past its time limit is closed; a server's job no runner takes within 30 minutes of its turn is
 * cancelled before anything ran on it (which stops the rest of the rollout); and a rollout left with held jobs
 * whose turn should have come is moved on.
 */
export async function sweepRunnerDeploys(now = new Date()): Promise<{ timedOut: number; expired: number }> {
  const stale = await prisma.runnerDeployJob.findMany({ where: { status: "running", leaseExpiresAt: { lt: now } }, take: 50, select: { id: true, organizationId: true } });
  const long = await prisma.runnerDeployJob.findMany({ where: { status: "running", claimedAt: { lt: new Date(now.getTime() - 65 * 60_000) } }, take: 50, select: { id: true, organizationId: true } });
  const cutoff = new Date(now.getTime() - RUNNER_DEPLOY_QUEUE_EXPIRY_MS);
  const old = await prisma.runnerDeployJob.findMany({ where: { status: "queued", OR: [{ queuedAt: { lt: cutoff } }, { queuedAt: null, createdAt: { lt: cutoff } }] }, take: 50, select: { id: true, organizationId: true } });
  const close = async (jobs: Array<{ id: string; organizationId: string }>, outcome: { status: RunnerDeployStatus; exitCode: null; reason: string }) =>
    (await Promise.allSettled(jobs.map((job) => finishRunnerDeploy(job.id, job.organizationId, outcome, now)))).filter((r) => r.status === "fulfilled" && r.value).length;
  const timedOut = (await close(stale, { status: "timed_out", exitCode: null, reason: "runner_stopped_reporting" })) + (await close(long, { status: "timed_out", exitCode: null, reason: "ran_past_its_time_limit" }));
  const expired = await close(old, { status: "cancelled", exitCode: null, reason: "no_runner_available" });
  const held = await prisma.runnerDeployJob.findMany({ where: { status: ROLLOUT_HELD, updatedAt: { lt: new Date(now.getTime() - 10 * 60_000) } }, take: 50, distinct: ["executionId"], select: { executionId: true, organizationId: true } }).catch(() => []);
  await Promise.allSettled(held.map((row) => settleRollout(row.organizationId, row.executionId, now)));
  // A pause nobody answered in 24 hours ends as a stop, never as a quiet success.
  const unanswered = await prisma.runnerDeployJob.findMany({ where: { onFailure: "ask", decision: null, status: { in: ["failed", "timed_out"] }, finishedAt: { lt: new Date(now.getTime() - GUIDED_PAUSE_MS) } }, take: 50, select: { id: true, organizationId: true, executionId: true, status: true } }).catch(() => []);
  for (const row of unanswered) {
    const moved = await prisma.runnerDeployJob.updateMany({ where: { id: row.id, status: row.status, decision: null }, data: { decision: "stop", decidedAt: now } }).catch(() => ({ count: 0 }));
    if (moved.count !== 1) continue;
    await audit(row.organizationId, null, "runner_deploy.pause_expired", row.executionId, "Nobody answered the paused deploy within 24 hours, so it stopped. Servers not started are not touched.", { jobId: runnerDeployJobId(row.id) }, "error");
    await settleRollout(row.organizationId, row.executionId, now).catch(() => undefined);
  }
  return { timedOut, expired };
}

/**
 * A person stops a deploy: every server not started yet is never touched, and a server running a step stops at
 * its runner's next report. Steps already run are not undone, and the audit line says so.
 */
export async function cancelRunnerDeploy(organizationId: string, jobId: string, userId: string, now = new Date()): Promise<{ ok: true } | { ok: false; error: "job_not_found" | "job_finished" }> {
  if (!isRunnerDeployJobId(jobId)) return { ok: false, error: "job_not_found" };
  const job = await prisma.runnerDeployJob.findFirst({ where: { id: runnerDeployRowId(jobId), organizationId } });
  if (!job) return { ok: false, error: "job_not_found" };
  const jobs = await prisma.runnerDeployJob.findMany({ where: { organizationId, executionId: job.executionId }, orderBy: [{ batch: "asc" }, { createdAt: "asc" }] });
  const open = jobs.filter((row) => !RUNNER_DEPLOY_FINAL.includes(row.status as RunnerDeployStatus));
  const paused = jobs.filter((row) => awaitsDecision(row));
  if (open.length === 0 && paused.length === 0) return { ok: false, error: "job_finished" };
  // A paused server's answer becomes "stop": it is the person's decision, recorded as such.
  if (paused.length) await prisma.runnerDeployJob.updateMany({ where: { id: { in: paused.map((row) => row.id) }, decision: null }, data: { decision: "stop", decidedByUserId: userId, decidedAt: now } });
  await prisma.runnerDeployJob.updateMany({ where: { id: { in: open.map((row) => row.id) }, status: { notIn: [...RUNNER_DEPLOY_FINAL] } }, data: { cancelRequested: true } });
  const running = open.filter((row) => row.status === "running");
  const waiting = open.filter((row) => row.status === "queued" || row.status === ROLLOUT_HELD);
  // With a server running, it carries the person's stop when it reports; servers not started are cancelled now
  // as untouched. With none running, the first waiting server carries the stop and the rest are untouched.
  for (const [index, row] of waiting.entries()) {
    const reason = running.length === 0 && index === 0 ? "cancelled_by_person" : ROLLOUT_STOPPED_REASON;
    await closeJob(row.id, organizationId, { status: "cancelled", exitCode: null, reason }, now);
  }
  await settleRollout(organizationId, job.executionId, now);
  const many = jobs.length > 1;
  await audit(organizationId, userId, "runner_deploy.cancel_requested", job.executionId, `Stop requested for the deploy of ${job.owner}/${job.name}@${job.commitSha.slice(0, 12)}${many ? ` (${waiting.length} server${waiting.length === 1 ? "" : "s"} not started will not be touched)` : ""}${running.length ? ". Steps already run are not undone." : ""}`);
  return { ok: true };
}

export type RunnerDeployServerRow = { jobId: string; serverId: string; serverName: string | null; batch: number; status: string; reason: string | null; failedStep: string | null; onFailure: string | null; decision: string | null; attempt: number; steps: Array<{ name: string; status: string }> };

/**
 * Recent runner deploys for the cockpit Runners page and the desktop Runs view: one row per deploy (a rollout to
 * several servers is one row), with each server's own job, batch and steps.
 */
export async function listRunnerDeploys(organizationId: string, take = 20) {
  const rows = await prisma.runnerDeployJob.findMany({ where: { organizationId }, orderBy: [{ createdAt: "desc" }, { batch: "asc" }], take: take * 4, select: { id: true, executionId: true, owner: true, name: true, commitSha: true, environmentId: true, serverId: true, batch: true, status: true, reason: true, failedStep: true, onFailure: true, decision: true, attempt: true, rollbackOf: true, skippedVariables: true, createdAt: true, finishedAt: true, durationMs: true, pipeline: true, steps: true, triggeredByUserId: true } });
  // Names only for reading: a missing or unreadable name leaves the sentence without it.
  const envIds = [...new Set(rows.map((row) => row.environmentId))];
  const envs = envIds.length ? await prisma.environment.findMany({ where: { id: { in: envIds }, organizationId }, select: { id: true, name: true } }).catch(() => []) : [];
  const envName = new Map(envs.map((e) => [e.id, e.name]));
  const names = await serverNames(organizationId, rows.map((row) => row.serverId));
  const groups = new Map<string, typeof rows>();
  for (const row of rows) groups.set(row.executionId, [...(groups.get(row.executionId) ?? []), row]);
  return [...groups.values()].slice(0, take).map((jobs) => {
    jobs.sort((a, b) => a.batch - b.batch || a.createdAt.getTime() - b.createdAt.getTime());
    const servers: RunnerDeployServerRow[] = jobs.map((row) => {
      const parsed = readStoredPipeline(row.pipeline);
      return {
        jobId: runnerDeployJobId(row.id), serverId: row.serverId, serverName: names.get(row.serverId) ?? null, batch: row.batch, status: row.status, reason: row.reason, failedStep: row.failedStep,
        onFailure: row.onFailure, decision: row.decision, attempt: row.attempt,
        steps: parsed.ok ? parsed.pipeline.steps.map((s, i) => ({ name: s.name, status: (Array.isArray(row.steps) ? (row.steps[i] as { status?: string } | undefined)?.status : undefined) ?? "waiting" })) : [],
      };
    });
    const focus = focusServer(servers);
    const head = jobs[0];
    const finished = jobs.every((row) => RUNNER_DEPLOY_FINAL.includes(row.status as RunnerDeployStatus));
    const finishedAt = finished ? new Date(Math.max(...jobs.map((row) => (row.finishedAt ?? row.createdAt).getTime()))) : null;
    return {
      id: focus.jobId, executionId: head.executionId, repository: `${head.owner}/${head.name}`, commitSha: head.commitSha, environmentId: head.environmentId, environmentName: envName.get(head.environmentId) ?? null, serverId: focus.serverId,
      status: rolloutOverallStatus(servers), reason: focus.reason, failedStep: focus.failedStep, rollbackOf: head.rollbackOf, skippedVariables: head.skippedVariables,
      createdAt: head.createdAt.toISOString(), finishedAt: finishedAt?.toISOString() ?? null, durationMs: finishedAt ? finishedAt.getTime() - head.createdAt.getTime() : null,
      steps: focus.steps, servers: servers.length > 1 ? servers : undefined,
      /** Set while a failed server waits for a person (guided failure): the job to answer and how far it got. */
      paused: awaitsDecision({ id: focus.jobId, ...focus }) ? { jobId: focus.jobId, serverName: focus.serverName, failedStep: focus.failedStep, attempt: focus.attempt, sentence: rolloutSentence(servers) } : null,
      triggeredByUserId: head.triggeredByUserId,
    };
  });
}

/** One deploy's log, masked again on the way out. */
export async function readRunnerDeployLog(organizationId: string, jobId: string): Promise<string | null> {
  if (!isRunnerDeployJobId(jobId)) return null;
  const row = await prisma.runnerDeployJob.findFirst({ where: { id: runnerDeployRowId(jobId), organizationId }, select: { logTail: true } });
  return row ? redactSecrets(row.logTail ?? "").text : null;
}
