import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { redactSecrets } from "@/lib/ai/contextRedaction";
import { appendTail, CI_LEASE_MS, cleanStepReports, parsePipeline, type CiPipeline } from "@/lib/ci/ciKernel";
import { ciGithubHeaders, ciGithubToken, readCiPipelineAt, type CiReport } from "@/lib/ci/ciJobs";
import {
  isSandboxRunId, SANDBOX_FINAL, SANDBOX_MAX_TIMEOUT_MINUTES, SANDBOX_QUEUE_EXPIRY_MS, sandboxAdmission, sandboxBaseFrom, sandboxRequest, sandboxRowId, sandboxRunId, sandboxRunView,
  sandboxWaitSeconds, type SandboxStatus,
} from "./sandboxKernel";

/**
 * Agent sandbox runs, the I/O side. A run is queued here by the Agent tool, claimed by a V19 Runner through
 * the same four runner endpoints as a test job (the runner cannot tell them apart and needs no update),
 * and read back by the Agent. Nothing here posts a commit status or touches the merge check.
 */

const GITHUB = "https://api.github.com";
type Server = { id: string; organizationId: string; status: string; ciEnabled?: boolean; agentRunsEnabled?: boolean };
type ToolResult = { ok: true; result: unknown } | { ok: false; error: string };
type Actor = { organizationId: string; userId: string };

const audit = (organizationId: string, actorUserId: string | null, kind: string, subjectId: string, summary: string, detailJson?: Record<string, unknown>, outcome?: "ok" | "blocked") =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "agent_sandbox_run", subjectId, summary, actorUserId, ...(outcome ? { outcome } : {}), ...(detailJson ? { detailJson } : {}) }).catch(() => undefined);

const takesAgentRuns = (server: Server) => server.status === "active" && server.ciEnabled === true && server.agentRunsEnabled === true;

/** Agent tool run_sandbox_commands. */
export async function requestSandboxRun(actor: Actor, args: unknown, fetchImpl: typeof fetch = fetch, now = new Date()): Promise<ToolResult> {
  const first = sandboxRequest(args);
  if (!first.ok) return { ok: false, error: first.error };
  const { owner, name, branch } = first.request;
  try {
    const repository = await prisma.repository.findFirst({ where: { organizationId: actor.organizationId, provider: "github", remoteOwner: owner, remoteName: name }, select: { id: true } });
    if (!repository) return { ok: false, error: "repository_not_in_workspace" };
    const runners = await prisma.hostingServer.count({ where: { organizationId: actor.organizationId, status: "active", ciEnabled: true, agentRunsEnabled: true } });
    if (runners === 0) return { ok: false, error: "no_sandbox_server: no server in this workspace is switched on for Agent runs. A workspace admin can switch one on in the cockpit under Runners." };
    const [active, today] = await Promise.all([
      prisma.agentSandboxRun.count({ where: { organizationId: actor.organizationId, requestedByUserId: actor.userId, status: { in: ["queued", "running"] } } }),
      prisma.agentSandboxRun.count({ where: { organizationId: actor.organizationId, createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60_000) } } }),
    ]);
    const admission = sandboxAdmission(active, today);
    if (admission !== "ok") return { ok: false, error: admission === "too_many_active" ? "too_many_active: two runs are already waiting or running for this person. Read them with read_sandbox_run first." : "daily_limit_reached: this workspace has used its sandbox runs for the last 24 hours." };
    const token = await ciGithubToken(actor.organizationId, owner, name);
    if (!token) return { ok: false, error: "github_not_connected" };
    const ref = await fetchImpl(`${GITHUB}/repos/${owner}/${name}/git/ref/heads/${branch.split("/").map(encodeURIComponent).join("/")}`, { headers: ciGithubHeaders(token), signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (ref?.status === 404) return { ok: false, error: "branch_not_found" };
    const body = ref?.ok ? await ref.json().catch(() => null) as { ref?: string; object?: { sha?: string } } | null : null;
    const commitSha = body?.ref === `refs/heads/${branch}` && typeof body.object?.sha === "string" && /^[0-9a-f]{40}$/.test(body.object.sha) ? body.object.sha : null;
    if (!commitSha) return { ok: false, error: "github_api_failed" };
    // The repository's own test environment (image, apt packages, plain env) when it has one. Never its secrets.
    const base = await readCiPipelineAt(token, owner, name, commitSha, fetchImpl).catch(() => null);
    const request = sandboxRequest(args, sandboxBaseFrom(base?.ok ? base.pipeline : null));
    if (!request.ok) return { ok: false, error: request.error };
    const row = await prisma.agentSandboxRun.create({ data: { organizationId: actor.organizationId, requestedByUserId: actor.userId, owner, name, branch, commitSha, pipeline: request.request.pipeline as object } });
    await audit(actor.organizationId, actor.userId, "agent_sandbox.run_requested", row.id, `The Agent asked to run ${request.request.pipeline.steps.length} command(s) on ${owner}/${name}@${commitSha.slice(0, 12)} (${branch}) in the sandbox`,
      { branch, commitSha, image: request.request.pipeline.image, commands: request.request.pipeline.steps.map((step) => step.name), timeoutMinutes: request.request.pipeline.timeoutMinutes });
    return { ok: true, result: { ...sandboxRunView(row, "", now), commands: request.request.pipeline.steps.map((step) => step.name), image: request.request.pipeline.image } };
  } catch {
    return { ok: false, error: "sandbox_unavailable" };
  }
}

/** Agent tool read_sandbox_run: the run's state, steps and the end of its log. Waits a short while for it to finish. */
export async function readSandboxRun(actor: Actor, args: unknown, deps: { sleep?: (ms: number) => Promise<void>; now?: () => Date } = {}): Promise<ToolResult> {
  const input = args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : null;
  const wait = input ? sandboxWaitSeconds(input.waitSeconds) : null;
  if (!input || !isSandboxRunId(input.runId) || wait === null || Object.keys(input).some((key) => key !== "runId" && key !== "waitSeconds")) return { ok: false, error: "invalid_sandbox_args" };
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = deps.now ?? (() => new Date());
  const deadline = now().getTime() + wait * 1000;
  try {
    for (;;) {
      const row = await prisma.agentSandboxRun.findFirst({ where: { id: sandboxRowId(input.runId), organizationId: actor.organizationId } });
      if (!row) return { ok: false, error: "sandbox_run_not_found" };
      if (SANDBOX_FINAL.includes(row.status as SandboxStatus) || now().getTime() >= deadline) {
        return { ok: true, result: sandboxRunView(row, redactSecrets(row.logTail ?? "").text, now()) };
      }
      await sleep(2500);
    }
  } catch {
    return { ok: false, error: "sandbox_unavailable" };
  }
}

/** How many Agent runs wait for this server (an hourly machine asks before it starts). */
export async function waitingSandboxRuns(server: Server): Promise<number> {
  if (!takesAgentRuns(server)) return 0;
  return prisma.agentSandboxRun.count({ where: { organizationId: server.organizationId, status: "queued", cancelRequested: false } });
}

/** A runner with nothing to test takes the oldest waiting Agent run, in the same shape as a test job. Never any secrets. */
export async function claimSandboxRun(server: Server, now = new Date()): Promise<{ jobId: string; commitSha: string; repository: string; pipeline: CiPipeline; secrets: Array<[string, string]> } | null> {
  if (!takesAgentRuns(server)) return null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const run = await prisma.agentSandboxRun.findFirst({ where: { organizationId: server.organizationId, status: "queued", cancelRequested: false }, orderBy: { createdAt: "asc" }, select: { id: true, owner: true, name: true, commitSha: true, pipeline: true } });
    if (!run) return null;
    const won = await prisma.agentSandboxRun.updateMany({ where: { id: run.id, status: "queued" }, data: { status: "running", serverId: server.id, claimedAt: now, leaseExpiresAt: new Date(now.getTime() + CI_LEASE_MS) } });
    if (won.count !== 1) continue;
    const parsed = parsePipeline(JSON.stringify(run.pipeline));
    if (!parsed.ok || parsed.pipeline.secrets?.length) {
      await finish(run.id, server.organizationId, { status: "failed", exitCode: null, reason: "pipeline_invalid" }, now);
      continue;
    }
    return { jobId: sandboxRunId(run.id), commitSha: run.commitSha, repository: `${run.owner}/${run.name}`, pipeline: parsed.pipeline, secrets: [] };
  }
  return null;
}

async function running(server: Server, runId: string) {
  return prisma.agentSandboxRun.findFirst({ where: { id: sandboxRowId(runId), organizationId: server.organizationId, serverId: server.id, status: "running" } });
}

/** GitHub's own short-lived download link for the exact commit of a running Agent run. */
export async function sandboxSourceLink(server: Server, runId: string, fetchImpl: typeof fetch = fetch): Promise<{ ok: true; url: string } | { ok: false; error: string; status: number }> {
  const run = await running(server, runId);
  if (!run) return { ok: false, error: "job_not_found", status: 404 };
  const token = await ciGithubToken(server.organizationId, run.owner, run.name);
  if (!token) return { ok: false, error: "github_not_connected", status: 409 };
  const res = await fetchImpl(`${GITHUB}/repos/${run.owner}/${run.name}/tarball/${run.commitSha}`, { headers: ciGithubHeaders(token), redirect: "manual", signal: AbortSignal.timeout(15_000) }).catch(() => null);
  const location = res?.headers.get("location") ?? "";
  if (!res || res.status < 300 || res.status > 399 || !/^https:\/\/codeload\.github\.com\//.test(location)) return { ok: false, error: "source_unavailable", status: 502 };
  return { ok: true, url: location };
}

/** Progress from the runner, as for a test job. */
export async function reportSandboxRun(server: Server, runId: string, report: CiReport, now = new Date()): Promise<{ ok: true; cancel: boolean } | { ok: false; error: string; status: number }> {
  const run = await running(server, runId);
  if (!run) return { ok: false, error: "job_not_found", status: 404 };
  const parsed = parsePipeline(JSON.stringify(run.pipeline));
  const steps = parsed.ok && report.steps !== undefined ? cleanStepReports(report.steps, parsed.pipeline) : null;
  const log = typeof report.log === "string" ? report.log.slice(0, 1_000_000) : "";
  const progress = { ...(log ? { logTail: appendTail(run.logTail, log) } : {}), ...(steps ? { steps: steps as object[] } : {}) };
  if (report.done) {
    const status = report.done.status;
    const finalStatus: SandboxStatus = status === "succeeded" || status === "failed" || status === "timed_out" || status === "cancelled" ? status : "failed";
    const exitCode = typeof report.done.exitCode === "number" && Number.isInteger(report.done.exitCode) ? report.done.exitCode : null;
    const reason = typeof report.done.reason === "string" ? report.done.reason.slice(0, 200) : null;
    await prisma.agentSandboxRun.update({ where: { id: run.id }, data: progress });
    await finish(run.id, server.organizationId, { status: finalStatus, exitCode, reason: run.cancelRequested && finalStatus === "cancelled" ? "cancelled_by_person" : reason }, now);
    return { ok: true, cancel: false };
  }
  // The run's own time limit holds on the server too: a runner that keeps reporting past it is
  // told to stop, and the run is closed as timed out instead of having its lease renewed forever.
  const limitMinutes = parsed.ok ? Math.min(parsed.pipeline.timeoutMinutes, SANDBOX_MAX_TIMEOUT_MINUTES) : SANDBOX_MAX_TIMEOUT_MINUTES;
  if (pastTimeLimit(run.claimedAt, limitMinutes, now)) {
    await prisma.agentSandboxRun.update({ where: { id: run.id }, data: progress });
    await finish(run.id, server.organizationId, { status: "timed_out", exitCode: null, reason: "ran_past_its_time_limit" }, now);
    return { ok: true, cancel: true };
  }
  await prisma.agentSandboxRun.update({ where: { id: run.id }, data: { leaseExpiresAt: new Date(now.getTime() + CI_LEASE_MS), ...progress } });
  return { ok: true, cancel: run.cancelRequested };
}

/** Closes a run once; true only when this call closed it. */
async function finish(id: string, organizationId: string, outcome: { status: SandboxStatus; exitCode: number | null; reason: string | null }, now: Date): Promise<boolean> {
  const run = await prisma.agentSandboxRun.findFirst({ where: { id, organizationId } });
  if (!run || SANDBOX_FINAL.includes(run.status as SandboxStatus)) return false;
  const durationMs = now.getTime() - run.createdAt.getTime();
  const done = await prisma.agentSandboxRun.updateMany({ where: { id, status: run.status }, data: { status: outcome.status, exitCode: outcome.exitCode, reason: outcome.reason, finishedAt: now, durationMs, leaseExpiresAt: null } });
  if (done.count === 1) await audit(organizationId, null, "agent_sandbox.run_finished", id, `Agent sandbox run on ${run.owner}/${run.name}@${run.commitSha.slice(0, 12)}: ${outcome.status}${outcome.reason ? ` (${outcome.reason})` : ""}`, { status: outcome.status, durationMs, exitCode: outcome.exitCode }, outcome.status === "succeeded" ? "ok" : "blocked");
  return done.count === 1;
}

/** Grace after a run's own time limit before the server closes it: the runner stops it first. */
export const SANDBOX_LIMIT_GRACE_MS = 5 * 60_000;

function pastTimeLimit(claimedAt: Date | null, limitMinutes: number, now: Date): boolean {
  return claimedAt !== null && now.getTime() > claimedAt.getTime() + limitMinutes * 60_000 + SANDBOX_LIMIT_GRACE_MS;
}

/**
 * 5-minute cron: a silent runner loses its run; a run still going past the longest time limit
 * (even with a runner that keeps reporting) is closed; a run no server takes in 30 minutes is
 * cancelled. Each run is closed on its own, so one that fails to close never holds up the rest.
 */
export async function sweepSandboxRuns(now = new Date()): Promise<{ timedOut: number; expired: number }> {
  const overdue = new Date(now.getTime() - SANDBOX_MAX_TIMEOUT_MINUTES * 60_000 - SANDBOX_LIMIT_GRACE_MS);
  const stale = await prisma.agentSandboxRun.findMany({ where: { status: "running", leaseExpiresAt: { lt: now } }, take: 50, select: { id: true, organizationId: true } });
  const long = await prisma.agentSandboxRun.findMany({ where: { status: "running", claimedAt: { lt: overdue }, leaseExpiresAt: { gte: now } }, take: 50, select: { id: true, organizationId: true } });
  const old = await prisma.agentSandboxRun.findMany({ where: { status: "queued", createdAt: { lt: new Date(now.getTime() - SANDBOX_QUEUE_EXPIRY_MS) } }, take: 50, select: { id: true, organizationId: true } });
  const close = async (runs: Array<{ id: string; organizationId: string }>, outcome: { status: SandboxStatus; exitCode: null; reason: string }) =>
    (await Promise.allSettled(runs.map((run) => finish(run.id, run.organizationId, outcome, now)))).filter((r) => r.status === "fulfilled" && r.value).length;
  const timedOut = (await close(stale, { status: "timed_out", exitCode: null, reason: "runner_stopped_reporting" }))
    + (await close(long, { status: "timed_out", exitCode: null, reason: "ran_past_its_time_limit" }));
  const expired = await close(old, { status: "cancelled", exitCode: null, reason: "no_runner_available" });
  return { timedOut, expired };
}

/** A person cancels a run in the cockpit: waiting stops at once, running stops at the runner's next report. */
export async function cancelSandboxRun(organizationId: string, runId: string, userId: string, now = new Date()): Promise<{ ok: true } | { ok: false; error: "job_not_found" | "job_finished" }> {
  if (!isSandboxRunId(runId)) return { ok: false, error: "job_not_found" };
  const run = await prisma.agentSandboxRun.findFirst({ where: { id: sandboxRowId(runId), organizationId } });
  if (!run) return { ok: false, error: "job_not_found" };
  if (SANDBOX_FINAL.includes(run.status as SandboxStatus)) return { ok: false, error: "job_finished" };
  if (run.status === "queued") {
    await prisma.agentSandboxRun.updateMany({ where: { id: run.id, status: "queued" }, data: { cancelRequested: true } });
    await finish(run.id, organizationId, { status: "cancelled", exitCode: null, reason: "cancelled_by_person" }, now);
  } else {
    await prisma.agentSandboxRun.updateMany({ where: { id: run.id, status: "running" }, data: { cancelRequested: true } });
  }
  await audit(organizationId, userId, "agent_sandbox.run_cancel_requested", run.id, `Cancel requested for an Agent sandbox run on ${run.owner}/${run.name}@${run.commitSha.slice(0, 12)}`);
  return { ok: true };
}

/** Recent Agent runs for the cockpit Runners page. Command text is shown to workspace members; logs stay on the run. */
export async function listSandboxRuns(organizationId: string, take = 20) {
  const rows = await prisma.agentSandboxRun.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take, select: { id: true, owner: true, name: true, branch: true, commitSha: true, status: true, reason: true, createdAt: true, claimedAt: true, finishedAt: true, durationMs: true, pipeline: true, requestedByUserId: true } });
  return rows.map((row) => {
    const parsed = parsePipeline(JSON.stringify(row.pipeline));
    return { id: sandboxRunId(row.id), repository: `${row.owner}/${row.name}`, branch: row.branch, commitSha: row.commitSha, status: row.status, reason: row.reason, createdAt: row.createdAt.toISOString(), finishedAt: row.finishedAt?.toISOString() ?? null, durationMs: row.durationMs, commands: parsed.ok ? parsed.pipeline.steps.map((step) => step.name) : [], requestedByUserId: row.requestedByUserId };
  });
}

