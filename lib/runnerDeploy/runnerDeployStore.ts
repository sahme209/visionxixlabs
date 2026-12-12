import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { announceDeploymentOutcome } from "@/lib/releaseops/deploymentOutcomeEvents";
import { recordFailedDeploymentIncident, type FailedDeploymentIncidentRepo } from "@/lib/releaseops/failedDeploymentIncident";
import { redactSecrets } from "@/lib/ai/contextRedaction";
import { appendTail, CI_LEASE_MS, cleanStepReports, parsePipeline, type CiPipeline } from "@/lib/ci/ciKernel";
import { ciGithubHeaders, ciGithubToken, type CiReport } from "@/lib/ci/ciJobs";
import { secretsForWorkload } from "@/lib/secrets/secretsStore";
import { secretEnvKey } from "@/lib/hosting/hostingPlatform";
import { mergeOutputs, validateOutputs } from "@/lib/releaseops/deploymentOutputs";
import {
  DEPLOY_PROCESS_PATH, firstFailedStep, outputsFromLog, isRunnerDeployJobId, pastRunnerDeployLimit, parseDeployProcess, RUNNER_DEPLOY_FINAL, RUNNER_DEPLOY_QUEUE_EXPIRY_MS,
  runnerDeployExecutionOutcome, runnerDeployJobId, runnerDeployRowId, runnerDeploySummary, type DeployProcessError, type RunnerDeployStatus,
} from "./runnerDeployKernel";
import { serverPlatform } from "./windowsSteps";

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

/**
 * The V19 Runner deploy target for a repository in an environment, or null. Throws when storage can't be read,
 * except when the table doesn't exist yet (migration not applied): then no target can exist, and deploys to the
 * other targets must keep working.
 */
export async function runnerTargetFor(organizationId: string, environmentId: string, repositoryFullName: string) {
  const row = await prisma.runnerDeployTarget.findUnique({ where: { environmentId_repositoryFullName: { environmentId, repositoryFullName: repositoryFullName.toLowerCase() } } })
    .catch((error: unknown) => { if (tableMissing(error)) return null; throw error; });
  if (!row || row.organizationId !== organizationId) return null;
  const server = await prisma.hostingServer.findUnique({ where: { id: row.serverId }, select: { organizationId: true, status: true, ciEnabled: true, name: true, facts: true } });
  if (!server || server.organizationId !== organizationId) return null;
  return { ...row, serverName: server.name, serverReady: server.status === "active" && server.ciEnabled === true, serverPlatform: serverPlatform(server.facts) };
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
 * reservation to queued and records the job the runner will run, in one transaction.
 */
export async function startRunnerDeploy(input: {
  organizationId: string; executionId: string; target: { id: string; serverId: string; environmentId: string };
  owner: string; name: string; commitSha: string; pipeline: CiPipeline; skippedVariables: string[]; rollbackOf?: string | null; triggeredByUserId: string | null;
}): Promise<string | null> {
  try {
    return await prisma.$transaction(async (tx) => {
      const moved = await tx.deploymentExecution.updateMany({ where: { id: input.executionId, organizationId: input.organizationId, status: "reserved" }, data: { status: "queued", deployMode: "runner" } });
      if (moved.count !== 1) return null;
      const job = await tx.runnerDeployJob.create({ data: {
        organizationId: input.organizationId, executionId: input.executionId, targetId: input.target.id, serverId: input.target.serverId, environmentId: input.target.environmentId,
        owner: input.owner, name: input.name, commitSha: input.commitSha, pipeline: input.pipeline as object, skippedVariables: input.skippedVariables.slice(0, 50),
        rollbackOf: input.rollbackOf ?? null, triggeredByUserId: input.triggeredByUserId,
      } });
      return runnerDeployJobId(job.id);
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
    const job = await prisma.runnerDeployJob.findFirst({ where: { organizationId: server.organizationId, serverId: server.id, status: "queued", cancelRequested: false }, orderBy: { createdAt: "asc" } })
      .catch((error: unknown) => { if (tableMissing(error)) return null; throw error; });
    if (!job) return null;
    const won = await prisma.runnerDeployJob.updateMany({ where: { id: job.id, status: "queued" }, data: { status: "running", claimedAt: now, leaseExpiresAt: new Date(now.getTime() + CI_LEASE_MS) } });
    if (won.count !== 1) continue;
    const parsed = parsePipeline(JSON.stringify(job.pipeline));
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
    await audit(server.organizationId, null, "runner_deploy.started", job.executionId, `A V19 Runner started deploying ${repository}@${job.commitSha.slice(0, 12)} (${parsed.pipeline.steps.length} step${parsed.pipeline.steps.length === 1 ? "" : "s"})`, { jobId: runnerDeployJobId(job.id), serverId: server.id, steps: parsed.pipeline.steps.map((s) => s.name), secrets: secrets.map(([k]) => k) });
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
  const parsed = parsePipeline(JSON.stringify(job.pipeline));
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

/** Closes a deploy once, and its deployment execution with it; true only when this call closed it. */
export async function finishRunnerDeploy(id: string, organizationId: string, outcome: { status: RunnerDeployStatus; exitCode: number | null; reason: string | null }, now = new Date()): Promise<boolean> {
  const job = await prisma.runnerDeployJob.findFirst({ where: { id, organizationId } });
  if (!job || RUNNER_DEPLOY_FINAL.includes(job.status as RunnerDeployStatus)) return false;
  const parsed = parsePipeline(JSON.stringify(job.pipeline));
  const failedStep = parsed.ok && outcome.status !== "succeeded" ? firstFailedStep(parsed.pipeline, job.steps) : null;
  const durationMs = now.getTime() - job.createdAt.getTime();
  const done = await prisma.runnerDeployJob.updateMany({ where: { id, status: job.status }, data: { status: outcome.status, exitCode: outcome.exitCode, reason: outcome.reason, failedStep, finishedAt: now, durationMs, leaseExpiresAt: null } });
  if (done.count !== 1) return false;
  const result = runnerDeployExecutionOutcome(outcome.status);
  const execution = await prisma.deploymentExecution.findFirst({ where: { id: job.executionId, organizationId } }).catch(() => null);
  if (!execution || execution.status === "completed") return true;
  const moved = await prisma.deploymentExecution.updateMany({ where: { id: execution.id, organizationId, status: execution.status }, data: { status: result.status, conclusion: result.conclusion, lastObservedAt: now, completedAt: now } }).catch(() => ({ count: 0 }));
  if (moved.count !== 1) return true;
  const summary = runnerDeploySummary(outcome.status, outcome.reason, failedStep);
  await audit(organizationId, null, "release.deploy_completed", execution.id, summary, { repositoryFullName: execution.repositoryFullName, environmentId: execution.environmentId, runner: true, jobId: runnerDeployJobId(job.id), status: outcome.status, failedStep, exitCode: outcome.exitCode, durationMs }, result.conclusion === "success" ? "ok" : "error");
  await announceDeploymentOutcome(execution, result.conclusion ?? "failure").catch(() => undefined);
  if (outcome.status === "failed" || outcome.status === "timed_out") await recordFailedDeploymentIncident(prisma as unknown as FailedDeploymentIncidentRepo, { execution, conclusion: "failure", rollback: "not_started", workflowUrl: null }).catch(() => undefined);
  return true;
}

/**
 * 5-minute cron: a silent runner loses its deploy (the outcome is said to be not known, never a success);
 * a deploy past its time limit is closed; a deploy no runner takes in 30 minutes is cancelled before anything ran.
 */
export async function sweepRunnerDeploys(now = new Date()): Promise<{ timedOut: number; expired: number }> {
  const stale = await prisma.runnerDeployJob.findMany({ where: { status: "running", leaseExpiresAt: { lt: now } }, take: 50, select: { id: true, organizationId: true } });
  const long = await prisma.runnerDeployJob.findMany({ where: { status: "running", claimedAt: { lt: new Date(now.getTime() - 65 * 60_000) } }, take: 50, select: { id: true, organizationId: true } });
  const old = await prisma.runnerDeployJob.findMany({ where: { status: "queued", createdAt: { lt: new Date(now.getTime() - RUNNER_DEPLOY_QUEUE_EXPIRY_MS) } }, take: 50, select: { id: true, organizationId: true } });
  const close = async (jobs: Array<{ id: string; organizationId: string }>, outcome: { status: RunnerDeployStatus; exitCode: null; reason: string }) =>
    (await Promise.allSettled(jobs.map((job) => finishRunnerDeploy(job.id, job.organizationId, outcome, now)))).filter((r) => r.status === "fulfilled" && r.value).length;
  const timedOut = (await close(stale, { status: "timed_out", exitCode: null, reason: "runner_stopped_reporting" })) + (await close(long, { status: "timed_out", exitCode: null, reason: "ran_past_its_time_limit" }));
  const expired = await close(old, { status: "cancelled", exitCode: null, reason: "no_runner_available" });
  return { timedOut, expired };
}

/** A person stops a deploy: waiting stops at once, running stops at the runner's next report. */
export async function cancelRunnerDeploy(organizationId: string, jobId: string, userId: string, now = new Date()): Promise<{ ok: true } | { ok: false; error: "job_not_found" | "job_finished" }> {
  if (!isRunnerDeployJobId(jobId)) return { ok: false, error: "job_not_found" };
  const job = await prisma.runnerDeployJob.findFirst({ where: { id: runnerDeployRowId(jobId), organizationId } });
  if (!job) return { ok: false, error: "job_not_found" };
  if (RUNNER_DEPLOY_FINAL.includes(job.status as RunnerDeployStatus)) return { ok: false, error: "job_finished" };
  await prisma.runnerDeployJob.updateMany({ where: { id: job.id, status: job.status }, data: { cancelRequested: true } });
  if (job.status === "queued") await finishRunnerDeploy(job.id, organizationId, { status: "cancelled", exitCode: null, reason: "cancelled_by_person" }, now);
  await audit(organizationId, userId, "runner_deploy.cancel_requested", job.executionId, `Stop requested for the deploy of ${job.owner}/${job.name}@${job.commitSha.slice(0, 12)}${job.status === "running" ? ". Steps already run are not undone." : ""}`);
  return { ok: true };
}

/** Recent runner deploys for the cockpit Runners page and the desktop Runs view. */
export async function listRunnerDeploys(organizationId: string, take = 20) {
  const rows = await prisma.runnerDeployJob.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take, select: { id: true, executionId: true, owner: true, name: true, commitSha: true, environmentId: true, serverId: true, status: true, reason: true, failedStep: true, rollbackOf: true, skippedVariables: true, createdAt: true, finishedAt: true, durationMs: true, pipeline: true, steps: true, triggeredByUserId: true } });
  // Names only for reading: a missing or unreadable name leaves the sentence without "to <environment>".
  const envIds = [...new Set(rows.map((row) => row.environmentId))];
  const envs = envIds.length ? await prisma.environment.findMany({ where: { id: { in: envIds }, organizationId }, select: { id: true, name: true } }).catch(() => []) : [];
  const envName = new Map(envs.map((e) => [e.id, e.name]));
  return rows.map((row) => {
    const parsed = parsePipeline(JSON.stringify(row.pipeline));
    return {
      id: runnerDeployJobId(row.id), executionId: row.executionId, repository: `${row.owner}/${row.name}`, commitSha: row.commitSha, environmentId: row.environmentId, environmentName: envName.get(row.environmentId) ?? null, serverId: row.serverId,
      status: row.status, reason: row.reason, failedStep: row.failedStep, rollbackOf: row.rollbackOf, skippedVariables: row.skippedVariables,
      createdAt: row.createdAt.toISOString(), finishedAt: row.finishedAt?.toISOString() ?? null, durationMs: row.durationMs,
      steps: parsed.ok ? parsed.pipeline.steps.map((s, i) => ({ name: s.name, status: (Array.isArray(row.steps) ? (row.steps[i] as { status?: string } | undefined)?.status : undefined) ?? "waiting" })) : [],
      triggeredByUserId: row.triggeredByUserId,
    };
  });
}

/** One deploy's log, masked again on the way out. */
export async function readRunnerDeployLog(organizationId: string, jobId: string): Promise<string | null> {
  if (!isRunnerDeployJobId(jobId)) return null;
  const row = await prisma.runnerDeployJob.findFirst({ where: { id: runnerDeployRowId(jobId), organizationId }, select: { logTail: true } });
  return row ? redactSecrets(row.logTail ?? "").text : null;
}
