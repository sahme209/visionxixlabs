/**
 * Pipeline run map — re-run or cancel a GitHub Actions run from V19.
 *
 * Owners and admins only (checked by the route). The request goes to GitHub
 * through the workspace's own V19 GitHub App with a token scoped to the one
 * repository, and every accepted action is written to V19's audit trail.
 * Re-running never skips a gate: protected environments ask for approval again.
 */

import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { scopedToken } from "./githubRunReader";
import { allowedRunActions, isRunAction, type ProviderRun, type RunAction } from "./runGraph";

export type RunControlResult =
  | { ok: true; action: RunAction }
  | { ok: false; error: string; status: number };

const PATH: Record<RunAction, string> = { rerun_failed: "rerun-failed-jobs", rerun: "rerun", cancel: "cancel" };
/** GitHub's "Enable debug logging": the re-run writes runner and step diagnostic logs. */
function debugBody(debug: boolean): { body?: string } {
  return debug ? { body: JSON.stringify({ enable_debug_logging: true }) } : {};
}
const VERB: Record<RunAction, string> = { rerun_failed: "Re-ran the failed jobs of", rerun: "Re-ran every job of", cancel: "Cancelled" };

export async function controlRun(input: { organizationId: string; userId: string; repository: string; runId: number; action: unknown; debug?: boolean; reason?: "superseded" | "superseded_auto" }): Promise<RunControlResult> {
  if (!isRunAction(input.action)) return { ok: false, error: "invalid_action", status: 400 };
  if (!Number.isSafeInteger(input.runId) || input.runId <= 0) return { ok: false, error: "run_not_found", status: 404 };
  const token = await scopedToken(input.organizationId, input.repository);
  if (!token.ok) return { ok: false, error: token.error, status: token.error === "invalid_repository" ? 400 : token.error === "repository_not_in_workspace" ? 404 : 409 };
  const ghHeaders = { Authorization: `Bearer ${token.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "v19-run-map/1.0" };
  const base = `https://api.github.com/repos/${token.path}/actions/runs/${input.runId}`;

  let run: ProviderRun;
  try {
    const res = await fetch(base, { headers: ghHeaders, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (res.status === 404) return { ok: false, error: "run_not_found", status: 404 };
    if (!res.ok) return { ok: false, error: "github_unavailable", status: 503 };
    run = await res.json() as ProviderRun;
  } catch {
    return { ok: false, error: "github_unavailable", status: 503 };
  }
  if (!allowedRunActions(run.status, run.conclusion).includes(input.action)) {
    return { ok: false, error: input.action === "cancel" ? "run_already_finished" : "run_still_running", status: 409 };
  }

  let res: Response;
  try {
    res = await fetch(`${base}/${PATH[input.action]}`, { method: "POST", headers: ghHeaders, cache: "no-store", signal: AbortSignal.timeout(10_000), ...debugBody(input.action !== "cancel" && input.debug === true) });
  } catch {
    return { ok: false, error: "github_unavailable", status: 503 };
  }
  if (res.status === 403) return { ok: false, error: "v19_cannot_control_runs", status: 409 };
  if (res.status === 409 || res.status === 422) return { ok: false, error: input.action === "cancel" ? "run_already_finished" : "run_still_running", status: 409 };
  if (!res.ok) return { ok: false, error: "github_unavailable", status: 503 };

  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: `pipeline_run.${input.action}`,
      subjectKind: "pipeline_run",
      subjectId: `${input.repository}#${input.runId}`,
      summary: `${VERB[input.action]} run ${run.run_number ?? input.runId} of ${run.name ?? "the workflow"} ${input.reason === "superseded" ? "because a newer run replaced it (pipeline speed)" : input.reason === "superseded_auto" ? "automatically because a newer run replaced it (pipeline speed)" : "from the run map"}${input.action !== "cancel" && input.debug === true ? " with debug logs" : ""}`,
      actorUserId: input.userId,
    });
  } catch { /* best-effort */ }
  return { ok: true, action: input.action };
}

/**
 * Re-runs one job (and, as GitHub does, the jobs that depend on it). GitHub only
 * accepts this once the whole run has finished. The job must belong to the run.
 */
export async function rerunJob(input: { organizationId: string; userId: string; repository: string; runId: number; jobId: number; debug?: boolean }): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  if (!Number.isSafeInteger(input.runId) || input.runId <= 0) return { ok: false, error: "run_not_found", status: 404 };
  if (!Number.isSafeInteger(input.jobId) || input.jobId <= 0) return { ok: false, error: "job_not_in_run", status: 404 };
  const token = await scopedToken(input.organizationId, input.repository);
  if (!token.ok) return { ok: false, error: token.error, status: token.error === "invalid_repository" ? 400 : token.error === "repository_not_in_workspace" ? 404 : 409 };
  const ghHeaders = { Authorization: `Bearer ${token.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "v19-run-map/1.0" };
  const api = `https://api.github.com/repos/${token.path}/actions`;
  let job: { run_id?: number; name?: string; status?: string };
  let run: ProviderRun;
  try {
    const [jobRes, runRes] = await Promise.all([
      fetch(`${api}/jobs/${input.jobId}`, { headers: ghHeaders, cache: "no-store", signal: AbortSignal.timeout(10_000) }),
      fetch(`${api}/runs/${input.runId}`, { headers: ghHeaders, cache: "no-store", signal: AbortSignal.timeout(10_000) }),
    ]);
    if (jobRes.status === 404) return { ok: false, error: "job_not_in_run", status: 404 };
    if (runRes.status === 404) return { ok: false, error: "run_not_found", status: 404 };
    if (!jobRes.ok || !runRes.ok) return { ok: false, error: "github_unavailable", status: 503 };
    job = await jobRes.json();
    run = await runRes.json() as ProviderRun;
  } catch {
    return { ok: false, error: "github_unavailable", status: 503 };
  }
  if (job.run_id !== input.runId) return { ok: false, error: "job_not_in_run", status: 404 };
  if (run.status !== "completed") return { ok: false, error: "run_still_running", status: 409 };
  let res: Response;
  try {
    res = await fetch(`${api}/jobs/${input.jobId}/rerun`, { method: "POST", headers: ghHeaders, cache: "no-store", signal: AbortSignal.timeout(10_000), ...debugBody(input.debug === true) });
  } catch {
    return { ok: false, error: "github_unavailable", status: 503 };
  }
  if (res.status === 403) return { ok: false, error: "v19_cannot_control_runs", status: 409 };
  if (res.status === 409 || res.status === 422) return { ok: false, error: "run_still_running", status: 409 };
  if (!res.ok) return { ok: false, error: "github_unavailable", status: 503 };
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: "pipeline_run.rerun_job",
      subjectKind: "pipeline_run",
      subjectId: `${input.repository}#${input.runId}`,
      summary: `Re-ran job ${String(job.name ?? input.jobId).slice(0, 200)} of run ${run.run_number ?? input.runId} of ${run.name ?? "the workflow"} from the run map${input.debug === true ? " with debug logs" : ""}`,
      actorUserId: input.userId,
    });
  } catch { /* best-effort */ }
  return { ok: true };
}
