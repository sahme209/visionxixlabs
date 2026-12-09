import "server-only";

import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/axiom/agent/rbacEngine";
import type { OrgRole } from "@/lib/axiom/enums";
import { cancelCiJob, rerunCiJob } from "./ciJobs";
import { flakyVerdict, parseAttempts } from "./ciKernel";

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

function shape(job: Record<string, unknown> & { pipeline: unknown; status: string; attempt: number; attempts: unknown }) {
  const { pipeline, attempts, ...rest } = job;
  return { ...rest, pipelineSteps: pipelineStepNames(pipeline), attempts: parseAttempts(attempts), flaky: flakyVerdict(job) };
}

/** One job by id. */
export async function readTestJob(organizationId: string, id: string): Promise<HttpOut> {
  if (!ID.test(id)) return fail("invalid_request", 400);
  try {
    const job = await prisma.ciJob.findFirst({ where: { id, organizationId }, select: JOB_SELECT });
    if (!job) return fail("job_not_found", 404);
    return { status: 200, body: { ok: true, data: shape(job) } };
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
    return { status: 200, body: { ok: true, data: job ? shape(job) : null } };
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
