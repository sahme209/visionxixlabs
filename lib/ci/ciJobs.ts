import "server-only";
import { hostedRunnersLive } from "./hostedRunners";

import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/prismaClient";
import { secretsForWorkload } from "@/lib/secrets/secretsStore";
import { secretEnvKey } from "@/lib/hosting/hostingPlatform";
import { loadAppEnv } from "@/lib/config/env";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import {
  appendTail, CI_CONTEXT, CI_FINAL, CI_LEASE_MS, CI_PIPELINE_PATH, CI_QUEUE_EXPIRY_MS, CI_SUPERSEDED_REASON, ciScopeOf, ciStatusFor, ciTarget, cleanStepReports,
  attemptRecord, CI_MAX_ATTEMPTS, ciRerunRefusal, parseAttempts, parsePipeline, someRunnerTakes, supersededJobs, supersededMainJobs, type CiJobStatus, type CiRerunRefusal, type CiPipeline, type CiScope, type CiTarget,
  githubYardstick,
} from "./ciKernel";

/**
 * V19 Runner store: queue a test job per commit, let a runner claim it, take its reports, post `v19/tests` to
 * GitHub and re-run the V19 merge check. Runners authenticate as hosting servers (lib/hosting/hostingStore.ts)
 * and never hold a GitHub token: V19 hands them a short-lived download link for the exact commit.
 */

const GITHUB = "https://api.github.com";
export const ciGithubHeaders = (token: string) => ({ Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "v19-runner" });

type Server = { id: string; organizationId: string; status: string; ciEnabled?: boolean; ciScope?: string | null };

export function ciJobPath(jobId: string): string { return `/control/runners/${encodeURIComponent(jobId)}`; }

export async function ciGithubToken(organizationId: string, owner: string, name: string): Promise<string | null> {
  const token = await resolveTenantScopedToken(organizationId, { owner, repo: name }).catch(() => null);
  return token?.ok ? token.token : null;
}

/** Read `.v19/ci.json` at the commit. null when the repository hasn't opted in at that commit. */
export async function readCiPipelineAt(token: string, owner: string, name: string, sha: string, fetchImpl: typeof fetch): Promise<{ ok: true; pipeline: CiPipeline } | { ok: false; error: string } | null> {
  const res = await fetchImpl(`${GITHUB}/repos/${owner}/${name}/contents/${CI_PIPELINE_PATH}?ref=${sha}`, { headers: { ...ciGithubHeaders(token), Accept: "application/vnd.github.raw+json" }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!res) return { ok: false, error: "github_api_failed" };
  if (res.status === 404) return null;
  if (!res.ok) return { ok: false, error: "github_api_failed" };
  const text = await res.text();
  if (text.length > 64 * 1024) return { ok: false, error: "pipeline_too_large" };
  const parsed = parsePipeline(text);
  // Test jobs run in the Linux test container; "os": "windows" is for deploy processes only.
  return parsed.ok && parsed.pipeline.os ? { ok: false, error: "pipeline_invalid_os" } : parsed;
}

/** Post `v19/tests` on the commit. Returns whether GitHub accepted it (the App may not have Commit statuses yet). */
async function postCiStatus(job: { id: string; organizationId: string; owner: string; name: string; commitSha: string }, status: CiJobStatus, durationMs: number | null, detail: string | null, fetchImpl: typeof fetch = fetch): Promise<"posted" | "not_posted"> {
  const token = await ciGithubToken(job.organizationId, job.owner, job.name);
  if (!token) return "not_posted";
  const { state, description } = ciStatusFor(status, durationMs, detail);
  const target = new URL(ciJobPath(job.id), loadAppEnv().appUrl).toString();
  const res = await fetchImpl(`${GITHUB}/repos/${job.owner}/${job.name}/statuses/${job.commitSha}`, { method: "POST", headers: { ...ciGithubHeaders(token), "Content-Type": "application/json" }, body: JSON.stringify({ state, description, context: CI_CONTEXT, target_url: target }), signal: AbortSignal.timeout(15_000) }).catch(() => null);
  return res?.status === 201 ? "posted" : "not_posted";
}

async function afterFinal(job: { id: string; organizationId: string; owner: string; name: string; commitSha: string }, status: CiJobStatus, durationMs: number | null, detail: string | null): Promise<void> {
  const posted = await postCiStatus(job, status, durationMs, detail).catch(() => "not_posted" as const);
  await prisma.ciJob.update({ where: { id: job.id }, data: { statusPosted: posted } }).catch(() => undefined);
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: job.organizationId, kind: "ci.job_finished", subjectKind: "ci_job", subjectId: job.id,
    outcome: status === "succeeded" ? "ok" : "blocked",
    summary: `V19 Runner tested ${job.owner}/${job.name}@${job.commitSha.slice(0, 12)}: ${status}${detail ? ` (${detail})` : ""}`,
    actorUserId: null,
    detailJson: { commitSha: job.commitSha, status, durationMs, statusPosted: posted },
  }).catch(() => undefined);
  // The merge check reads v19/tests like any other test, so re-check the pull requests on this commit now.
  const { recheckGithubCommit } = await import("@/lib/connectors/github/githubMergeCheckRun");
  await recheckGithubCommit(job.organizationId, `github:${job.owner}/${job.name}`, job.commitSha).catch(() => undefined);
}

/**
 * A pull request got a new head: stop testing its older ones. A queued job is cancelled at once; a running one is
 * told to stop at the runner's next report (about 3 seconds). Best-effort, and never touches default-branch jobs.
 */
async function supersedeOlderJobs(organizationId: string, repositoryId: string, target: CiTarget, now: Date, scopes: readonly CiScope[] = []): Promise<number> {
  if (target.event === "push") {
    // Only when every runner is "newest commit on main": waiting older pushes to the branch give way to this one.
    if (!scopes.length || scopes.some((scope) => scope === "all")) return 0;
    const waiting = await prisma.ciJob.findMany({ where: { organizationId, repositoryId, event: "push", ref: target.ref, status: "queued" }, take: 50 });
    let replaced = 0;
    for (const job of supersededMainJobs(target, scopes, waiting)) {
      const done = await prisma.ciJob.updateMany({ where: { id: job.id, status: "queued" }, data: { status: "cancelled", reason: CI_SUPERSEDED_REASON, cancelRequested: true, finishedAt: now } });
      if (done.count === 1) { replaced++; await afterFinal(job, "cancelled", null, "a newer commit landed on this branch and is tested instead"); }
    }
    return replaced;
  }
  if (target.event !== "pull_request" || target.prNumber === null) return 0;
  const open = await prisma.ciJob.findMany({ where: { organizationId, repositoryId, prNumber: target.prNumber, event: "pull_request", status: { in: ["queued", "running"] } }, take: 20 });
  let stopped = 0;
  for (const job of supersededJobs(target, open)) {
    if (job.status === "queued") {
      const done = await prisma.ciJob.updateMany({ where: { id: job.id, status: "queued" }, data: { status: "cancelled", reason: CI_SUPERSEDED_REASON, cancelRequested: true, finishedAt: now } });
      if (done.count === 1) { stopped++; await afterFinal(job, "cancelled", null, "a newer commit was pushed to this pull request"); continue; }
    }
    const asked = await prisma.ciJob.updateMany({ where: { id: job.id, status: "running", cancelRequested: false }, data: { cancelRequested: true, reason: CI_SUPERSEDED_REASON } });
    stopped += asked.count;
  }
  return stopped;
}

/**
 * GitHub webhook: queue a test job for this commit in every workspace that registered the repository and has a
 * runner switched on. Best-effort; a repository without `.v19/ci.json` at the commit is left alone.
 */
export async function enqueueCiForDelivery(eventKind: string, payload: unknown, fetchImpl: typeof fetch = fetch): Promise<number> {
  const target = ciTarget(eventKind, payload);
  if (!target) return 0;
  const repositories = await prisma.repository.findMany({ where: { provider: "github", remoteOwner: target.owner, remoteName: target.name }, select: { id: true, organizationId: true }, take: 20 });
  let queued = 0;
  for (const repository of repositories) {
    const runners = await prisma.hostingServer.findMany({ where: { organizationId: repository.organizationId, status: "active", ciEnabled: true }, select: { ciScope: true }, take: 40 });
    const scopes = runners.map((runner) => ciScopeOf(runner.ciScope));
    // V19-hosted runners take every run once switched on; their machine only exists while there is work.
    if (hostedRunnersLive()) {
      const hosted = await prisma.hostedRunnerSetting.findUnique({ where: { organizationId: repository.organizationId }, select: { enabled: true } }).catch(() => null);
      if (hosted?.enabled) scopes.push("all");
    }
    // No runner would take this event (for example a pull request when the only runner tests main): leave GitHub to it.
    if (!someRunnerTakes(scopes, target.event)) continue;
    const token = await ciGithubToken(repository.organizationId, target.owner, target.name);
    if (!token) continue;
    const parsed = await readCiPipelineAt(token, target.owner, target.name, target.commitSha, fetchImpl);
    if (!parsed) continue;
    const existing = await prisma.ciJob.findFirst({ where: { organizationId: repository.organizationId, repositoryId: repository.id, commitSha: target.commitSha }, select: { id: true } });
    if (existing) continue;
    const base = { organizationId: repository.organizationId, repositoryId: repository.id, owner: target.owner, name: target.name, commitSha: target.commitSha, ref: target.ref, prNumber: target.prNumber, event: target.event };
    const job = await prisma.ciJob.create({
      data: parsed.ok
        ? { ...base, pipeline: parsed.pipeline as object }
        : { ...base, pipeline: {}, status: "failed", reason: parsed.error, finishedAt: new Date(), durationMs: 0 },
    }).catch(() => null);
    if (!job) continue; // a parallel delivery queued it first
    queued++;
    await supersedeOlderJobs(repository.organizationId, repository.id, target, new Date(), scopes).catch(() => undefined);
    if (!parsed.ok) { await afterFinal(job, "failed", null, `${CI_PIPELINE_PATH} is invalid (${parsed.error})`); continue; }
    const posted = await postCiStatus(job, "queued", null, null, fetchImpl).catch(() => "not_posted" as const);
    await prisma.ciJob.update({ where: { id: job.id }, data: { statusPosted: posted } }).catch(() => undefined);
  }
  return queued;
}

/**
 * A runner asks for work, claimed atomically. Default-branch pushes go first (a release waits on them and there are
 * few), then pull requests, oldest first. "push" sorts after "pull_request", so `event: "desc"` puts pushes first.
 */
export async function claimCiJob(server: Server, now = new Date()): Promise<{ jobId: string; commitSha: string; repository: string; pipeline: CiPipeline; secrets: Array<[string, string]> } | null> {
  if (server.status !== "active" || !server.ciEnabled) return null;
  const where = { ...claimable(server), ...(await paidForOnly(server)) };
  for (let attempt = 0; attempt < 3; attempt++) {
    const job = await prisma.ciJob.findFirst({ where, orderBy: [{ event: "desc" }, { createdAt: "asc" }], select: { id: true, owner: true, name: true, commitSha: true, pipeline: true, event: true } });
    if (!job) return null;
    const won = await prisma.ciJob.updateMany({ where: { id: job.id, status: "queued" }, data: { status: "running", serverId: server.id, claimedAt: now, leaseExpiresAt: new Date(now.getTime() + CI_LEASE_MS) } });
    if (won.count !== 1) continue;
    const parsed = parsePipeline(JSON.stringify(job.pipeline));
    if (!parsed.ok) {
      await finishCiJob(server, job.id, { status: "failed", exitCode: null, reason: parsed.error }, now);
      continue;
    }
    postCiStatus({ ...job, organizationId: server.organizationId }, "running", null, null).catch(() => undefined);
    // V19 Secrets: default-branch pushes only, and only secrets shared by every environment (never production's own).
    const secrets = job.event === "push" && parsed.pipeline.secrets?.length
      ? (await secretsForWorkload(server.organizationId, parsed.pipeline.secrets, null, { kind: "runner", key: `repo:${job.owner}/${job.name}`, id: job.id, label: `Tests on ${job.owner}/${job.name}` }, now).catch(() => ({ values: [] as Array<[string, string]> }))).values.map(([n, v]) => [secretEnvKey(n), v] as [string, string])
      : [];
    return { jobId: job.id, commitSha: job.commitSha, repository: `${job.owner}/${job.name}`, pipeline: parsed.pipeline, secrets };
  }
  return null;
}

/**
 * A machine V19 runs for the workspace (V19-hosted runners) takes only runs whose cost is already held
 * from the workspace's balance, so nothing it runs goes unpaid. The workspace's own servers take anything.
 */
async function paidForOnly(server: Server): Promise<{ id?: { in: string[] } }> {
  const hosted = await prisma.hostedRunnerMachine.findFirst({ where: { hostingServerId: server.id }, select: { id: true } }).catch(() => null);
  if (!hosted) return {};
  const held = await prisma.hostedRunCharge.findMany({ where: { organizationId: server.organizationId, status: "held" }, select: { ciJobId: true }, take: 200 });
  return { id: { in: held.map((h) => h.ciJobId) } };
}

/** The waiting jobs this runner may take: all of its workspace's, or only default-branch pushes. */
function claimable(server: Server) {
  return { organizationId: server.organizationId, status: "queued", cancelRequested: false, ...(ciScopeOf(server.ciScope) === "newest_main" ? { event: "push" } : {}) };
}

/**
 * How many jobs wait for this runner. A machine that is rented by the hour asks this before it starts, so it
 * only runs (and only costs) when there is work. 0 when the server isn't switched on for test jobs.
 */
export async function waitingCiJobs(server: Server): Promise<number> {
  if (server.status !== "active" || !server.ciEnabled) return 0;
  return prisma.ciJob.count({ where: { ...claimable(server), ...(await paidForOnly(server)) } });
}

async function runningJob(server: Server, jobId: string) {
  return prisma.ciJob.findFirst({ where: { id: jobId, organizationId: server.organizationId, serverId: server.id, status: "running" } });
}

/**
 * A short-lived download link (GitHub's own, valid a few minutes) for the exact commit of a running job.
 * The runner downloads straight from GitHub; V19 never streams the source and the runner never holds a token.
 */
export async function ciSourceLink(server: Server, jobId: string, fetchImpl: typeof fetch = fetch): Promise<{ ok: true; url: string } | { ok: false; error: string; status: number }> {
  const job = await runningJob(server, jobId);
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

export interface CiReport { log?: unknown; steps?: unknown; done?: { status?: unknown; exitCode?: unknown; reason?: unknown } }

/** Progress from the runner: log text, step states and, at the end, the outcome. Tells it whether to stop. */
export async function reportCiJob(server: Server, jobId: string, report: CiReport, now = new Date()): Promise<{ ok: true; cancel: boolean } | { ok: false; error: string; status: number }> {
  const job = await runningJob(server, jobId);
  if (!job) return { ok: false, error: "job_not_found", status: 404 };
  const parsed = parsePipeline(JSON.stringify(job.pipeline));
  const steps = parsed.ok && report.steps !== undefined ? cleanStepReports(report.steps, parsed.pipeline) : null;
  const log = typeof report.log === "string" ? report.log.slice(0, 1_000_000) : "";
  if (report.done) {
    const status = report.done.status;
    const finalStatus: CiJobStatus = status === "succeeded" || status === "failed" || status === "timed_out" || status === "cancelled" ? status : "failed";
    const exitCode = typeof report.done.exitCode === "number" && Number.isInteger(report.done.exitCode) ? report.done.exitCode : null;
    const reason = typeof report.done.reason === "string" ? report.done.reason.slice(0, 200) : null;
    await prisma.ciJob.update({ where: { id: job.id }, data: { ...(log ? { logTail: appendTail(job.logTail, log) } : {}), ...(steps ? { steps: steps as object[] } : {}) } });
    await finishCiJob(server, job.id, { status: finalStatus, exitCode, reason }, now);
    return { ok: true, cancel: false };
  }
  await prisma.ciJob.update({ where: { id: job.id }, data: { leaseExpiresAt: new Date(now.getTime() + CI_LEASE_MS), ...(log ? { logTail: appendTail(job.logTail, log) } : {}), ...(steps ? { steps: steps as object[] } : {}) } });
  return { ok: true, cancel: job.cancelRequested };
}

async function finishCiJob(server: Server, jobId: string, outcome: { status: CiJobStatus; exitCode: number | null; reason: string | null }, now: Date): Promise<void> {
  const job = await prisma.ciJob.findFirst({ where: { id: jobId, organizationId: server.organizationId } });
  if (!job || CI_FINAL.includes(job.status as CiJobStatus)) return;
  const durationMs = now.getTime() - job.createdAt.getTime();
  // A job V19 stopped because a newer commit arrived keeps that reason, whatever the runner calls the stop.
  const superseded = outcome.status === "cancelled" && job.reason === CI_SUPERSEDED_REASON;
  const reason = superseded ? CI_SUPERSEDED_REASON : outcome.reason;
  const done = await prisma.ciJob.updateMany({ where: { id: job.id, status: job.status }, data: { status: outcome.status, exitCode: outcome.exitCode, reason, finishedAt: now, durationMs, leaseExpiresAt: null } });
  if (done.count === 1) await afterFinal(job, outcome.status, durationMs, superseded ? "a newer commit was pushed to this pull request" : outcome.reason);
}

/** 5-minute cron: a runner that went silent loses its job; jobs no runner takes in 6 hours are cancelled. */
export async function sweepCiJobs(now = new Date()): Promise<{ timedOut: number; expired: number }> {
  const stale = await prisma.ciJob.findMany({ where: { status: "running", leaseExpiresAt: { lt: now } }, take: 50 });
  const old = await prisma.ciJob.findMany({ where: { status: "queued", createdAt: { lt: new Date(now.getTime() - CI_QUEUE_EXPIRY_MS) } }, take: 50 });
  let timedOut = 0, expired = 0;
  // Each job is closed on its own: one that fails to close is picked up again next tick and never
  // holds up the rest.
  for (const job of stale) {
    try {
      const durationMs = now.getTime() - job.createdAt.getTime();
      const done = await prisma.ciJob.updateMany({ where: { id: job.id, status: "running" }, data: { status: "timed_out", reason: "runner_stopped_reporting", finishedAt: now, durationMs, leaseExpiresAt: null } });
      if (done.count === 1) { timedOut++; await afterFinal(job, "timed_out", durationMs, "the runner stopped reporting"); }
    } catch { /* next tick */ }
  }
  for (const job of old) {
    try {
      const done = await prisma.ciJob.updateMany({ where: { id: job.id, status: "queued" }, data: { status: "cancelled", reason: "no_runner_available", finishedAt: now } });
      if (done.count === 1) { expired++; await afterFinal(job, "cancelled", null, "no V19 runner picked it up within 6 hours"); }
    } catch { /* next tick */ }
  }
  return { timedOut, expired };
}

/** A person cancels a job: a queued one stops at once; a running one stops at the runner's next report. */
export async function cancelCiJob(organizationId: string, jobId: string, userId: string, now = new Date()): Promise<{ ok: true } | { ok: false; error: "job_not_found" | "job_finished" }> {
  const job = await prisma.ciJob.findFirst({ where: { id: jobId, organizationId } });
  if (!job) return { ok: false, error: "job_not_found" };
  if (CI_FINAL.includes(job.status as CiJobStatus)) return { ok: false, error: "job_finished" };
  if (job.status === "queued") {
    const done = await prisma.ciJob.updateMany({ where: { id: job.id, status: "queued" }, data: { status: "cancelled", reason: "cancelled_by_person", cancelRequested: true, finishedAt: now } });
    if (done.count === 1) await afterFinal(job, "cancelled", null, "cancelled in V19");
  } else {
    await prisma.ciJob.updateMany({ where: { id: job.id, status: "running" }, data: { cancelRequested: true } });
  }
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "ci.job_cancel_requested", subjectKind: "ci_job", subjectId: job.id, summary: `Cancel requested for V19 Runner job on ${job.owner}/${job.name}@${job.commitSha.slice(0, 12)}`, actorUserId: userId }).catch(() => undefined);
  return { ok: true };
}

/**
 * Run a finished job's tests again on the same commit (a person asked: a flaky test, a runner that died). The same
 * row goes back to the queue with its results cleared, v19/tests goes back to pending and the merge check re-reads it.
 */
export async function rerunCiJob(organizationId: string, jobId: string, userId: string, now = new Date()): Promise<{ ok: true } | { ok: false; error: "job_not_found" | "no_runner" | CiRerunRefusal }> {
  const job = await prisma.ciJob.findFirst({ where: { id: jobId, organizationId } });
  if (!job) return { ok: false, error: "job_not_found" };
  const refusal = ciRerunRefusal(job);
  if (refusal) return { ok: false, error: refusal };
  // Only a server that would take this kind of job counts: a main-only runner never picks up a pull request.
  const runners = await prisma.hostingServer.findMany({ where: { organizationId, status: "active", ciEnabled: true }, select: { ciScope: true }, take: 40 });
  if (!someRunnerTakes(runners.map((runner) => ciScopeOf(runner.ciScope)), job.event === "pull_request" ? "pull_request" : "push")) return { ok: false, error: "no_runner" };
  // Keep the attempt that is being replaced, so why it failed is still there after the rerun (and a later pass
  // on the same commit can be called flaky). At most CI_MAX_ATTEMPTS - 1 earlier attempts exist.
  const attempt = job.attempt ?? 1;
  const attempts = [...parseAttempts(job.attempts), attemptRecord(job, userId)].slice(-(CI_MAX_ATTEMPTS - 1));
  const reset = await prisma.ciJob.updateMany({
    where: { id: job.id, status: job.status, attempt },
    data: {
      attempt: attempt + 1, attempts: attempts as unknown as Prisma.InputJsonValue,
      status: "queued", createdAt: now, serverId: null, claimedAt: null, leaseExpiresAt: null, finishedAt: null, durationMs: null, exitCode: null,
      steps: Prisma.DbNull, logTail: null, reason: null, cancelRequested: false, githubDurationMs: null, githubWorkflow: null, githubComparedAt: null,
    },
  });
  if (reset.count !== 1) return { ok: false, error: "job_not_finished" };
  const posted = await postCiStatus(job, "queued", null, null).catch(() => "not_posted" as const);
  await prisma.ciJob.update({ where: { id: job.id }, data: { statusPosted: posted } }).catch(() => undefined);
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "ci.job_rerun_requested", subjectKind: "ci_job", subjectId: job.id, summary: `Asked V19 Runner to test ${job.owner}/${job.name}@${job.commitSha.slice(0, 12)} again (was ${job.status}; attempt ${attempt + 1} of ${CI_MAX_ATTEMPTS})`, actorUserId: userId, detailJson: { previousStatus: job.status, previousReason: job.reason, attempt: attempt + 1 } }).catch(() => undefined);
  const { recheckGithubCommit } = await import("@/lib/connectors/github/githubMergeCheckRun");
  await recheckGithubCommit(organizationId, `github:${job.owner}/${job.name}`, job.commitSha).catch(() => undefined);
  return { ok: true };
}

/**
 * The GitHub Actions wall time for the same commit, read once a job is final and GitHub's runs have finished:
 * the yardstick `githubYardstick` picks (the slowest passing run, only when nothing there was cancelled or failed).
 */
export async function compareWithGithub(job: { id: string; organizationId: string; owner: string; name: string; commitSha: string; status: string; githubComparedAt: Date | null; finishedAt: Date | null }, now = new Date(), fetchImpl: typeof fetch = fetch): Promise<void> {
  if (job.githubComparedAt || !CI_FINAL.includes(job.status as CiJobStatus) || !job.finishedAt) return;
  const token = await ciGithubToken(job.organizationId, job.owner, job.name);
  if (!token) return;
  const res = await fetchImpl(`${GITHUB}/repos/${job.owner}/${job.name}/actions/runs?head_sha=${job.commitSha}&per_page=50`, { headers: ciGithubHeaders(token), signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res?.ok) return;
  const body = await res.json().catch(() => null) as { workflow_runs?: Array<{ name?: string; status?: string; conclusion?: string | null; created_at?: string; updated_at?: string; event?: string }> } | null;
  const runs = (body?.workflow_runs ?? []).filter((run) => run.event === "pull_request" || run.event === "push");
  const pending = runs.some((run) => run.status !== "completed");
  // Wait for GitHub to finish, but not forever: after a day, record whatever there is (possibly nothing).
  if (pending && now.getTime() - job.finishedAt.getTime() < 24 * 3600_000) return;
  const best = githubYardstick(runs);
  await prisma.ciJob.update({ where: { id: job.id }, data: { githubComparedAt: now, githubDurationMs: best?.ms ?? null, githubWorkflow: best?.name ?? null } }).catch(() => undefined);
}

/** Cron: fill in GitHub's time for recently finished jobs that don't have it yet. */
export async function compareFinishedCiJobs(now = new Date()): Promise<number> {
  const jobs = await prisma.ciJob.findMany({ where: { githubComparedAt: null, finishedAt: { gt: new Date(now.getTime() - 2 * 24 * 3600_000) }, status: { in: [...CI_FINAL] } }, orderBy: { finishedAt: "desc" }, take: 20 });
  let compared = 0;
  for (const job of jobs) { await compareWithGithub(job, now).catch(() => undefined); compared++; }
  return compared;
}
