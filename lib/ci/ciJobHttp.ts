import { failedTestsForJob } from "./failedTests";
import "server-only";

import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/axiom/agent/rbacEngine";
import type { OrgRole } from "@/lib/axiom/enums";
import { cancelCiJob, rerunCiJob } from "./ciJobs";
import { failedStepName, flakyVerdict, parseAttempts } from "./ciKernel";
import { FLAKY_WINDOW_DAYS, stepFlakes, stepHistoryLine } from "./flakyReport";
import { readFlakyReport } from "./flakyReportServer";
import { unusualSteps } from "./stepTrend";
import { readTrendJobs } from "./stepTrendServer";

/**
 * One V19 Runner test job, read the same way by the cockpit (/api/control/runners/{id}) and the desktop app
 * (/api/desktop/runner-jobs). Returns `{ status, body }` so each route only does its own sign-in check.
 */

export type HttpOut = { status: number; body: Record<string, unknown> };
const fail = (error: string, status: number): HttpOut => ({ status, body: { ok: false, error } });

const JOB_SELECT = {
  id: true, owner: true, name: true, commitSha: true, ref: true, prNumber: true, event: true, status: true, pipeline: true, steps: true, logTail: true,
  createdAt: true, claimedAt: true, finishedAt: true, durationMs: true, exitCode: true, reason: true, statusPosted: true, githubDurationMs: true,
  githubWorkflow: true, cancelRequested: true, attempt: true, attempts: true,
} as const;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SHA = /^[0-9a-f]{7,64}$/i;
const REPO_PART = /^[A-Za-z0-9_.-]{1,100}$/;

/** The step names the pipeline asked for, so a job that hasn't started a step still lists it. */
function pipelineStepNames(pipeline: unknown): string[] {
  const steps = (pipeline as { steps?: unknown } | null)?.steps;
  return Array.isArray(steps) ? steps.flatMap((step) => typeof (step as { name?: unknown })?.name === "string" ? [(step as { name: string }).name] : []) : [];
}

type JobRow = Record<string, unknown> & { owner: string; name: string; pipeline: unknown; status: string; steps: unknown; attempt: number; attempts: unknown };

/**
 * The history line for the step that failed (or flaked) in this job: has it flaked in this repository in the last
 * 30 days? Only read for a failure or a flaky pass. Best-effort: when the history can't be read the job still shows,
 * with `stepHistory: null` (never a made-up "never flaked").
 */
async function stepHistory(organizationId: string, job: JobRow, flaky: ReturnType<typeof flakyVerdict>) {
  const failed = job.status === "failed" || job.status === "timed_out";
  const step = failed ? failedStepName(job.steps) : flaky?.failedStep ?? null;
  if (!step || (!failed && !flaky)) return null;
  try {
    const report = await readFlakyReport(organizationId, { owner: job.owner, name: job.name });
    const flakes = stepFlakes(report, `${job.owner}/${job.name}`, step);
    return { step, flakes, windowDays: FLAKY_WINDOW_DAYS, line: stepHistoryLine({ status: job.status, flaky: Boolean(flaky), step, flakes }) };
  } catch {
    return null;
  }
}

/**
 * Steps of a finished job that took clearly longer than usual in its repository. Best-effort: `null` when the
 * history can't be read (never an empty list, which would say "nothing slower"), and for a job still in progress.
 */
async function slowSteps(organizationId: string, job: JobRow) {
  if (job.status === "queued" || job.status === "running") return null;
  try {
    const { jobs } = await readTrendJobs(organizationId, { owner: job.owner, name: job.name });
    return unusualSteps({ owner: job.owner, name: job.name, commitSha: String(job.commitSha), steps: job.steps }, jobs);
  } catch {
    return null;
  }
}

async function shape(organizationId: string, job: JobRow) {
  const { pipeline, attempts, ...rest } = job;
  const flaky = flakyVerdict(job);
  const [history, slow] = await Promise.all([stepHistory(organizationId, job, flaky), slowSteps(organizationId, job)]);
  const earlier = parseAttempts(attempts);
  return { ...rest, pipelineSteps: pipelineStepNames(pipeline), attempts: earlier, flaky, stepHistory: history, slowSteps: slow, failedTests: failedTestsForJob({ status: job.status, logTail: typeof job.logTail === "string" ? job.logTail : null, attempts: earlier }) };
}

/** One job by id. */
export async function readTestJob(organizationId: string, id: string): Promise<HttpOut> {
  if (!ID.test(id)) return fail("invalid_request", 400);
  try {
    const job = await prisma.ciJob.findFirst({ where: { id, organizationId }, select: JOB_SELECT });
    if (!job) return fail("job_not_found", 404);
    return { status: 200, body: { ok: true, data: await shape(organizationId, job) } };
  } catch {
    return fail("ci_unavailable", 503);
  }
}

function commitWhere(organizationId: string, repository: string | null, commitSha: string | null) {
  const [owner, name, extra] = (repository ?? "").split("/");
  if (!owner || !name || extra !== undefined || !REPO_PART.test(owner) || !REPO_PART.test(name) || !commitSha || !SHA.test(commitSha)) return null;
  return { organizationId, owner: { equals: owner, mode: "insensitive" as const }, name: { equals: name, mode: "insensitive" as const }, commitSha: { startsWith: commitSha.toLowerCase() } };
}

/** Just the id of a commit's test job, for linking a v19/tests check to it. null when there is none or the read fails. */
export async function commitTestJobId(organizationId: string, repository: string, commitSha: string): Promise<string | null> {
  const where = commitWhere(organizationId, repository, commitSha);
  if (!where) return null;
  const job = await prisma.ciJob.findFirst({ where, orderBy: { createdAt: "desc" }, select: { id: true } }).catch(() => null);
  return job?.id ?? null;
}

/** The test job for one commit of a repository ("owner/name"), or `null` when V19 Runner hasn't tested it. */
export async function readCommitTestJob(organizationId: string, repository: string | null, commitSha: string | null): Promise<HttpOut> {
  const where = commitWhere(organizationId, repository, commitSha);
  if (!where) return fail("invalid_request", 400);
  try {
    const job = await prisma.ciJob.findFirst({
      where,
      orderBy: { createdAt: "desc" },
      select: JOB_SELECT,
    });
    return { status: 200, body: { ok: true, data: job ? await shape(organizationId, job) : null } };
  } catch {
    return fail("ci_unavailable", 503);
  }
}

/** Cancel a queued or running job. Allowed for roles that may apply changes (same rule as the cockpit). */
export async function cancelTestJob(organizationId: string, id: string, actor: { userId: string; role: string | undefined }): Promise<HttpOut> {
  if (!ID.test(id)) return fail("invalid_payload", 400);
  if (!actor.role || !hasPermission(actor.role as OrgRole, "actions:apply")) return fail("forbidden_role", 403);
  try {
    const result = await cancelCiJob(organizationId, id, actor.userId);
    if (!result.ok) return fail(result.error, result.error === "job_not_found" ? 404 : 409);
    return { status: 200, body: { ok: true, data: {} } };
  } catch {
    return fail("ci_unavailable", 503);
  }
}

/** Run a finished job again on the same commit. Same rule as cancelling: roles that may apply changes. */
export async function rerunTestJob(organizationId: string, id: string, actor: { userId: string; role: string | undefined }): Promise<HttpOut> {
  if (!ID.test(id)) return fail("invalid_payload", 400);
  if (!actor.role || !hasPermission(actor.role as OrgRole, "actions:apply")) return fail("forbidden_role", 403);
  try {
    const result = await rerunCiJob(organizationId, id, actor.userId);
    if (!result.ok) return fail(result.error, result.error === "job_not_found" ? 404 : 409);
    return { status: 200, body: { ok: true, data: {} } };
  } catch {
    return fail("ci_unavailable", 503);
  }
}
