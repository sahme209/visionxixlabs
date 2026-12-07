/**
 * Pipeline run map — GitHub Actions read boundary.
 *
 * Reads one workflow run (and the short list of recent runs) through the
 * workspace's own V19 GitHub App installation, with a token scoped to exactly
 * the one repository asked for. Read-only: re-running and cancelling live in
 * runControl.ts. The builds themselves keep running on GitHub's machines.
 */

import "server-only";

import { prisma } from "@/lib/db";
import { resolveTenantScopedToken, parseRepositoryFullName } from "@/lib/connectors/github/resolveTenantScopedToken";
import {
  buildRunGraph, gatewayRequestRunId, localWorkflowPath, parseWorkflowJobs, toRunListItem,
  type GatewayRequestForRun, type ProviderAnnotation, type ProviderJob, type ProviderPendingDeployment, type ProviderRun, type RunGraph, type RunHistorySample, type RunListItem,
} from "./runGraph";
import { extractLogTail, sliceLogByTime, type JobLog } from "./logTail";
export type { JobLog } from "./logTail";

export type RunReadError = "invalid_repository" | "repository_not_in_workspace" | "github_not_connected" | "github_token_unavailable" | "run_not_found" | "job_not_in_run" | "step_not_in_job" | "step_not_started" | "log_unavailable" | "github_unavailable";

const GITHUB_TIMEOUT_MS = 10_000;

function headers(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "v19-run-map/1.0" };
}

async function getJson<T>(path: string, token: string): Promise<{ ok: true; body: T } | { ok: false; status: number }> {
  try {
    const res = await fetch(`https://api.github.com${path}`, { headers: headers(token), cache: "no-store", signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS) });
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, body: await res.json() as T };
  } catch {
    return { ok: false, status: 0 };
  }
}

async function getRaw(path: string, token: string): Promise<string | null> {
  try {
    const res = await fetch(`https://api.github.com${path}`, { headers: { ...headers(token), Accept: "application/vnd.github.raw+json" }, cache: "no-store", signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS) });
    if (!res.ok) return null;
    const text = await res.text();
    return text.length <= 512 * 1024 ? text : null;
  } catch {
    return null;
  }
}

export interface WorkspaceRepository { fullName: string; defaultBranch: string }

/** GitHub repositories this workspace has connected, most recently added first. */
export async function listWorkspaceGithubRepositories(organizationId: string): Promise<WorkspaceRepository[]> {
  try {
    const rows = await prisma.repository.findMany({
      where: { organizationId, provider: "github" },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { remoteOwner: true, remoteName: true, defaultBranch: true },
    });
    return rows.map((r) => ({ fullName: `${r.remoteOwner}/${r.remoteName}`, defaultBranch: r.defaultBranch }));
  } catch {
    return [];
  }
}

export async function scopedToken(organizationId: string, repository: string): Promise<{ ok: true; token: string; path: string } | { ok: false; error: RunReadError }> {
  const parsed = parseRepositoryFullName(repository);
  if (!parsed) return { ok: false, error: "invalid_repository" };
  // A token is only minted for a repository the workspace itself registered.
  const repos = await listWorkspaceGithubRepositories(organizationId);
  if (!repos.some((r) => r.fullName.toLowerCase() === repository.toLowerCase())) return { ok: false, error: "repository_not_in_workspace" };
  const token = await resolveTenantScopedToken(organizationId, parsed);
  if (!token.ok) return { ok: false, error: token.error };
  return { ok: true, token: token.token, path: `${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}` };
}

export async function listRecentRuns(organizationId: string, repository: string): Promise<{ ok: true; runs: RunListItem[] } | { ok: false; error: RunReadError }> {
  const token = await scopedToken(organizationId, repository);
  if (!token.ok) return token;
  const res = await getJson<{ workflow_runs?: ProviderRun[] }>(`/repos/${token.path}/actions/runs?per_page=20&exclude_pull_requests=true`, token.token);
  if (!res.ok) return { ok: false, error: "github_unavailable" };
  return { ok: true, runs: (res.body.workflow_runs ?? []).map(toRunListItem) };
}

/** V19 gateway requests raised from this run (gate.sh writes "(run <id>)" into the summary). */
async function gatewayRequestsForRun(organizationId: string, repository: string, runId: number): Promise<GatewayRequestForRun[]> {
  try {
    const rows = await prisma.agentGatewayRequest.findMany({
      where: { organizationId, summary: { contains: `(run ${runId})` }, target: { startsWith: `${repository}@`, mode: "insensitive" } },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, environment: true, status: true, summary: true, createdAt: true, decidedAt: true, decisionNote: true, firstApproverUserId: true, expiresAt: true },
    });
    const now = Date.now();
    return rows
      .filter((r) => gatewayRequestRunId(r.summary) === runId)
      .map((r) => ({
        id: r.id,
        environment: r.environment,
        status: r.status === "pending" && r.expiresAt.getTime() <= now ? "expired" : r.status,
        summary: r.summary,
        createdAt: r.createdAt.toISOString(),
        decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
        decisionNote: r.decisionNote,
        awaitingSecondApprover: Boolean(r.firstApproverUserId) && r.status === "pending",
      }));
  } catch {
    return [];
  }
}

/* ─────────────── baseline history (cached: it only changes when a run finishes) ─────────────── */

const HISTORY_TTL_MS = 10 * 60_000;
const HISTORY_SAMPLES = 5;
const historyCache = new Map<string, { at: number; samples: RunHistorySample[] }>();

async function recentSuccessfulRuns(organizationId: string, repoPath: string, token: string, run: ProviderRun): Promise<RunHistorySample[]> {
  const file = run.path?.split("/").pop();
  if (!file || !/^[A-Za-z0-9._-]+\.ya?ml$/.test(file)) return [];
  const key = `${organizationId}|${repoPath}|${file}|${run.head_branch ?? ""}`.toLowerCase();
  const cached = historyCache.get(key);
  if (cached && Date.now() - cached.at < HISTORY_TTL_MS) return cached.samples;
  const branch = run.head_branch ? `&branch=${encodeURIComponent(run.head_branch)}` : "";
  const list = await getJson<{ workflow_runs?: ProviderRun[] }>(`/repos/${repoPath}/actions/workflows/${encodeURIComponent(file)}/runs?status=success&per_page=${HISTORY_SAMPLES + 1}&exclude_pull_requests=true${branch}`, token);
  if (!list.ok) return [];
  const earlier = (list.body.workflow_runs ?? []).filter((r) => r.id !== run.id).slice(0, HISTORY_SAMPLES);
  const samples = (await Promise.all(earlier.map(async (r) => {
    const jobs = await getJson<{ jobs?: ProviderJob[] }>(`/repos/${repoPath}/actions/runs/${r.id}/jobs?per_page=100&filter=latest`, token);
    return jobs.ok ? { run: r, jobs: jobs.body.jobs ?? [] } : null;
  }))).filter((x): x is RunHistorySample => x !== null);
  if (historyCache.size > 200) historyCache.delete(historyCache.keys().next().value as string);
  historyCache.set(key, { at: Date.now(), samples });
  return samples;
}

/* ─────────────── annotations (cached: a finished job's annotations never change) ─────────────── */

const ANNOTATION_JOBS = 30;
const annotationCache = new Map<string, ProviderAnnotation[]>();

/**
 * Errors and warnings GitHub attached to each finished job. A job's check run has
 * the job's id. If the V19 App has no Checks permission GitHub answers 403; the
 * map then simply shows none (the job log still shows ##[error] lines).
 */
async function annotationsFor(repoPath: string, token: string, jobs: ProviderJob[]): Promise<Record<number, ProviderAnnotation[]>> {
  const finished = jobs.filter((j) => j.status === "completed" && j.conclusion !== "skipped").slice(0, ANNOTATION_JOBS);
  const entries = await Promise.all(finished.map(async (job): Promise<[number, ProviderAnnotation[]]> => {
    const key = `${repoPath}#${job.id}`.toLowerCase();
    const cached = annotationCache.get(key);
    if (cached) return [job.id, cached];
    const res = await getJson<ProviderAnnotation[]>(`/repos/${repoPath}/check-runs/${job.id}/annotations?per_page=50`, token);
    const list = res.ok && Array.isArray(res.body) ? res.body : [];
    // Only remember answers GitHub actually gave; a timeout is tried again next poll.
    if (res.ok || res.status === 403 || res.status === 404) {
      if (annotationCache.size > 2000) annotationCache.delete(annotationCache.keys().next().value as string);
      annotationCache.set(key, list);
    }
    return [job.id, list];
  }));
  return Object.fromEntries(entries);
}

/** Reusable workflows in this repository that the run's workflow calls, read at the run's commit (at most 8). */
async function reusableWorkflowsFor(repoPath: string, token: string, workflowYaml: string | null, sha: string | undefined): Promise<Record<string, string | null>> {
  if (!workflowYaml || !sha) return {};
  const paths = [...new Set((parseWorkflowJobs(workflowYaml) ?? []).map((spec) => localWorkflowPath(spec.uses)).filter((p): p is string => Boolean(p)))].slice(0, 8);
  const texts = await Promise.all(paths.map((path) => getRaw(`/repos/${repoPath}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(sha)}`, token)));
  return Object.fromEntries(paths.map((path, i) => [path, texts[i]]));
}

export async function readRunGraph(organizationId: string, repository: string, runId: number, now = new Date()): Promise<{ ok: true; graph: RunGraph } | { ok: false; error: RunReadError }> {
  if (!Number.isSafeInteger(runId) || runId <= 0) return { ok: false, error: "run_not_found" };
  const token = await scopedToken(organizationId, repository);
  if (!token.ok) return token;
  const base = `/repos/${token.path}/actions/runs/${runId}`;
  const run = await getJson<ProviderRun>(base, token.token);
  if (!run.ok) return { ok: false, error: run.status === 404 ? "run_not_found" : "github_unavailable" };

  const [jobs, artifacts, pending, gateway, workflowYaml, history] = await Promise.all([
    getJson<{ jobs?: ProviderJob[] }>(`${base}/jobs?per_page=100&filter=latest`, token.token),
    getJson<{ total_count?: number; artifacts?: Array<{ name?: string; size_in_bytes?: number; expired?: boolean }> }>(`${base}/artifacts?per_page=100`, token.token),
    getJson<ProviderPendingDeployment[]>(`${base}/pending_deployments`, token.token),
    gatewayRequestsForRun(organizationId, repository, runId),
    run.body.path && run.body.head_sha && /^\.github\/workflows\/[A-Za-z0-9._/-]+\.ya?ml$/.test(run.body.path)
      ? getRaw(`/repos/${token.path}/contents/${run.body.path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(run.body.head_sha)}`, token.token)
      : Promise.resolve(null),
    recentSuccessfulRuns(organizationId, token.path, token.token, run.body),
  ]);
  if (!jobs.ok) return { ok: false, error: "github_unavailable" };
  const jobList = jobs.body.jobs ?? [];
  const [reusableWorkflows, annotations] = await Promise.all([
    reusableWorkflowsFor(token.path, token.token, workflowYaml, run.body.head_sha),
    annotationsFor(token.path, token.token, jobList),
  ]);

  return {
    ok: true,
    graph: buildRunGraph({
      repository,
      run: run.body,
      jobs: jobList,
      workflowYaml,
      reusableWorkflows,
      annotations,
      pendingDeployments: pending.ok && Array.isArray(pending.body) ? pending.body : [],
      gatewayRequests: gateway,
      artifacts: artifacts.ok && typeof artifacts.body.total_count === "number" ? artifacts.body.total_count : null,
      artifactItems: artifacts.ok && Array.isArray(artifacts.body.artifacts) ? artifacts.body.artifacts : [],
      now,
      history,
    }),
  };
}

/* ─────────────────────────── failure log ─────────────────────────── */

const LOG_KEEP_BYTES = 256 * 1024;
const STEP_LOG_KEEP_BYTES = 2 * 1024 * 1024;
const STEP_LOG_LINES = 400;

/** Reads at most the last `keepBytes` of a response body, so a huge log never fills memory. */
export async function tailOf(res: Response, keepBytes = LOG_KEEP_BYTES): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let kept = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    kept += value.byteLength;
    while (chunks.length > 1 && kept - chunks[0].byteLength >= keepBytes) kept -= chunks.shift()!.byteLength;
  }
  const merged = new Uint8Array(kept);
  let offset = 0;
  for (const c of chunks) { merged.set(c, offset); offset += c.byteLength; }
  const start = Math.max(0, merged.byteLength - keepBytes);
  return new TextDecoder("utf-8", { fatal: false }).decode(merged.subarray(start));
}


/**
 * The end of one job's log, for a job that belongs to the given run. With `step`,
 * only the lines written while that step ran. GitHub serves a job's log once the
 * job has started writing it; while a job runs, each read returns what is there so far.
 */
export async function readJobLog(organizationId: string, repository: string, runId: number, jobId: number, step: number | null = null): Promise<{ ok: true; log: JobLog } | { ok: false; error: RunReadError }> {
  if (step !== null && (!Number.isSafeInteger(step) || step <= 0)) return { ok: false, error: "step_not_in_job" };
  if (!Number.isSafeInteger(runId) || runId <= 0 || !Number.isSafeInteger(jobId) || jobId <= 0) return { ok: false, error: "job_not_in_run" };
  const token = await scopedToken(organizationId, repository);
  if (!token.ok) return token;
  const job = await getJson<ProviderJob & { run_id?: number }>(`/repos/${token.path}/actions/jobs/${jobId}`, token.token);
  if (!job.ok) return { ok: false, error: job.status === 404 ? "job_not_in_run" : "github_unavailable" };
  if (job.body.run_id !== runId) return { ok: false, error: "job_not_in_run" };
  const stepInfo = step === null ? null : job.body.steps?.find((s) => s.number === step) ?? null;
  if (step !== null && !stepInfo) return { ok: false, error: "step_not_in_job" };
  if (stepInfo && !stepInfo.started_at) return { ok: false, error: "step_not_started" };
  let text: string;
  try {
    // GitHub answers with a short-lived redirect to the log file; fetch drops our token on that cross-origin hop.
    const res = await fetch(`https://api.github.com/repos/${token.path}/actions/jobs/${jobId}/logs`, { headers: headers(token.token), cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return { ok: false, error: res.status === 404 || res.status === 410 ? "log_unavailable" : "github_unavailable" };
    text = await tailOf(res, stepInfo ? STEP_LOG_KEEP_BYTES : LOG_KEEP_BYTES);
  } catch {
    return { ok: false, error: "github_unavailable" };
  }
  const failed = job.body.steps?.find((s) => s.conclusion === "failure" || s.conclusion === "timed_out");
  const live = job.body.status !== "completed";
  const base = { jobId, jobName: job.body.name, failedStep: failed?.name ?? null, url: job.body.html_url ?? null, live };
  if (!stepInfo) return { ok: true, log: { ...base, step: null, ...extractLogTail(text) } };
  const slice = sliceLogByTime(text, stepInfo.started_at!, stepInfo.completed_at ?? null);
  const tail = extractLogTail(slice.text, STEP_LOG_LINES);
  // When the kept window starts after the step began, earlier lines of the step were cut.
  return { ok: true, log: { ...base, step: { number: stepInfo.number ?? step!, name: stepInfo.name }, ...tail, truncated: tail.truncated || !slice.reachedStart } };
}
