/**
 * Pipeline run map — shared HTTP handlers. The web cockpit (/api/control/pipeline-runs)
 * and the desktop app (/api/desktop/pipeline-runs) authenticate differently but
 * answer identically once the caller's workspace is known.
 */

import "server-only";

import { NextResponse } from "next/server";
import { listRecentRuns, listWorkspaceGithubRepositories, readJobLog, readRunGraph, type RunReadError } from "./githubRunReader";
import { decidePipelineGate } from "./gateDecision";
import { controlRun, rerunJob } from "./runControl";
import { cancelSupersededRuns, readAutoCancel, readPipelineSpeed, setAutoCancel } from "./pipelineSpeedReader";
import { CONTEXT_SAMPLE_LIMIT, chooseContextRepository } from "./contextRepository";

const noStore = { "Cache-Control": "private, no-store" };

const READ_STATUS: Record<RunReadError, number> = {
  invalid_repository: 400,
  repository_not_in_workspace: 404,
  github_not_connected: 409,
  github_token_unavailable: 503,
  run_not_found: 404,
  job_not_in_run: 404,
  step_not_in_job: 404,
  step_not_started: 409,
  log_unavailable: 410,
  github_unavailable: 503,
};

const ID = /^[1-9]\d{0,19}$/;

export function fail(error: string, status: number, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });
}

/**
 * The repository the Runs views open on. An explicit request wins; otherwise the repository with a
 * run in flight, then the caller's remembered choice, then the newest activity (contextRepository.ts).
 * Run lists already read while sampling are handed back so the chosen one is not read twice.
 */
async function resolveRepository(organizationId: string, repositories: { fullName: string }[], requested: string | null, preferred: string | null) {
  if (requested) {
    const fullName = repositories.find((r) => r.fullName.toLowerCase() === requested.toLowerCase())?.fullName ?? null;
    return fullName ? { fullName, reason: "requested" as const, runs: null } : null;
  }
  if (repositories.length === 1) return { fullName: repositories[0].fullName, reason: "only" as const, runs: null };
  const sample = repositories.slice(0, CONTEXT_SAMPLE_LIMIT);
  const read = await Promise.all(sample.map(async (r) => {
    const runs = await listRecentRuns(organizationId, r.fullName).catch(() => null);
    return { fullName: r.fullName, runs: runs && runs.ok ? runs.runs : null };
  }));
  const choice = chooseContextRepository(read, preferred)!;
  return { ...choice, runs: read.find((r) => r.fullName === choice.fullName)?.runs ?? null };
}

/** GET list: the workspace's GitHub repositories and recent runs for the chosen one. */
export async function handleRunList(organizationId: string, requestedRepository: string | null, preferredRepository: string | null = null) {
  const repositories = await listWorkspaceGithubRepositories(organizationId);
  if (!repositories.length) return NextResponse.json({ ok: true, data: { repositories: [], repository: null, chosenBecause: null, runs: [] } }, { headers: noStore });
  const choice = await resolveRepository(organizationId, repositories, requestedRepository, preferredRepository);
  if (!choice) return fail("repository_not_in_workspace", 404);
  const repository = choice.fullName;
  const runs = choice.runs ? { ok: true as const, runs: choice.runs } : await listRecentRuns(organizationId, repository);
  if (!runs.ok) return fail(runs.error, READ_STATUS[runs.error], { repositories: repositories.map((r) => r.fullName), repository });
  return NextResponse.json({ ok: true, data: { repositories: repositories.map((r) => r.fullName), repository, chosenBecause: choice.reason, runs: runs.runs } }, { headers: noStore });
}

export async function handleRunGraph(organizationId: string, repository: string | null, runIdParam: string) {
  if (!repository) return fail("invalid_repository", 400);
  if (!ID.test(runIdParam)) return fail("run_not_found", 404);
  const result = await readRunGraph(organizationId, repository, Number(runIdParam));
  if (!result.ok) return fail(result.error, READ_STATUS[result.error]);
  return NextResponse.json({ ok: true, data: result.graph }, { headers: noStore });
}

export async function handleGateDecision(input: { organizationId: string; userId: string; userEmail: string | null; runIdParam: string; body: unknown }) {
  if (!/^[1-9]\d{0,19}$/.test(input.runIdParam)) return fail("gate_not_in_run", 404);
  const body = input.body && typeof input.body === "object" ? input.body as Record<string, unknown> : {};
  const result = await decidePipelineGate({
    organizationId: input.organizationId,
    userId: input.userId,
    userEmail: input.userEmail,
    repository: typeof body.repository === "string" ? body.repository : "",
    runId: Number(input.runIdParam),
    gate: body.gate,
    decision: body.decision,
    note: body.note,
  });
  if (!result.ok) return fail(result.error, result.status, { ...(result.settingsUrl ? { settingsUrl: result.settingsUrl } : {}), ...(result.message ? { message: result.message } : {}) });
  return NextResponse.json({ ok: true, data: { state: result.state } }, { headers: noStore });
}

/** GET the end of one job's log (the failing step's output), for a job in this run. */
export async function handleJobLog(organizationId: string, repository: string | null, runIdParam: string, jobIdParam: string, stepParam: string | null = null) {
  if (!repository) return fail("invalid_repository", 400);
  if (!ID.test(runIdParam) || !ID.test(jobIdParam)) return fail("job_not_in_run", 404);
  if (stepParam !== null && !/^[1-9]\d{0,3}$/.test(stepParam)) return fail("step_not_in_job", 404);
  const result = await readJobLog(organizationId, repository, Number(runIdParam), Number(jobIdParam), stepParam === null ? null : Number(stepParam));
  if (!result.ok) return fail(result.error, READ_STATUS[result.error]);
  return NextResponse.json({ ok: true, data: result.log }, { headers: noStore });
}

/**
 * POST { repository, action: "rerun_failed" | "rerun" | "cancel" } or
 * { repository, action: "rerun_job", jobId } — owners and admins (checked by the route).
 */
export async function handleRunAction(input: { organizationId: string; userId: string; runIdParam: string; body: unknown }) {
  if (!ID.test(input.runIdParam)) return fail("run_not_found", 404);
  const body = input.body && typeof input.body === "object" ? input.body as Record<string, unknown> : {};
  if (body.action === "rerun_job") {
    const jobId = typeof body.jobId === "number" ? body.jobId : typeof body.jobId === "string" && ID.test(body.jobId) ? Number(body.jobId) : NaN;
    const result = await rerunJob({ organizationId: input.organizationId, userId: input.userId, repository: typeof body.repository === "string" ? body.repository : "", runId: Number(input.runIdParam), jobId, debug: body.debug === true });
    if (!result.ok) return fail(result.error, result.status);
    return NextResponse.json({ ok: true, data: { action: "rerun_job" } }, { headers: noStore });
  }
  const result = await controlRun({
    organizationId: input.organizationId,
    userId: input.userId,
    repository: typeof body.repository === "string" ? body.repository : "",
    runId: Number(input.runIdParam),
    action: body.action,
    debug: body.debug === true,
  });
  if (!result.ok) return fail(result.error, result.status);
  return NextResponse.json({ ok: true, data: { action: result.action } }, { headers: noStore });
}

/** GET pipeline speed for one of the workspace's GitHub repositories (defaults to the one in context). */
export async function handlePipelineSpeed(organizationId: string, requestedRepository: string | null, preferredRepository: string | null = null) {
  const repositories = await listWorkspaceGithubRepositories(organizationId);
  if (!repositories.length) return NextResponse.json({ ok: true, data: { repositories: [], repository: null, report: null } }, { headers: noStore });
  const choice = await resolveRepository(organizationId, repositories, requestedRepository, preferredRepository);
  if (!choice) return fail("repository_not_in_workspace", 404);
  const repository = choice.fullName;
  const result = await readPipelineSpeed(organizationId, repository);
  if (!result.ok) return fail(result.error, READ_STATUS[result.error], { repositories: repositories.map((r) => r.fullName), repository });
  return NextResponse.json({ ok: true, data: { repositories: repositories.map((r) => r.fullName), repository, chosenBecause: choice.reason, report: result.report, autoCancel: await readAutoCancel(organizationId, repository) } }, { headers: noStore });
}

/** POST cancel the runs a newer run of the same workflow and branch already replaced. */
export async function handleCancelSuperseded(input: { organizationId: string; userId: string; body: unknown }) {
  const body = input.body && typeof input.body === "object" ? input.body as Record<string, unknown> : {};
  const repository = typeof body.repository === "string" ? body.repository : "";
  const result = await cancelSupersededRuns({ organizationId: input.organizationId, userId: input.userId, repository });
  if (!result.ok) return fail(result.error, READ_STATUS[result.error]);
  return NextResponse.json({ ok: true, data: { cancelled: result.cancelled, skipped: result.skipped } }, { headers: noStore });
}

/** POST switch automatic cancel of replaced runs on or off for one repository. */
export async function handleAutoCancelSetting(input: { organizationId: string; userId: string; body: unknown }) {
  const body = input.body && typeof input.body === "object" ? input.body as Record<string, unknown> : {};
  if (typeof body.enabled !== "boolean") return fail("enabled_required", 400);
  const result = await setAutoCancel({ organizationId: input.organizationId, userId: input.userId, repository: typeof body.repository === "string" ? body.repository : "", enabled: body.enabled });
  if (!result.ok) return fail(result.error, READ_STATUS[result.error]);
  return NextResponse.json({ ok: true, data: { enabled: result.enabled } }, { headers: noStore });
}
