/**
 * Pipeline speed — GitHub Actions read boundary (read-only, cached).
 *
 * Reads the last 7 days of workflow runs for one repository the workspace connected, through its
 * own V19 GitHub App token scoped to that repository, plus the jobs of the most recent finished
 * runs. Approval waits come from V19's own agent-gateway records; "cancelled by V19" from the audit
 * trail. Cancelling replaced runs reuses runControl (owners/admins, audited per run).
 */

import "server-only";

import { prisma } from "@/lib/db";
import { scopedToken, type RunReadError } from "./githubRunReader";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { approvalWait, autoCancelTargets, summarizePipelineSpeed, type PipelineSpeedSummary, type SpeedSample, type SpeedStat } from "./pipelineSpeed";
import { controlRun } from "./runControl";
import { adviseFromRuns, withFlakyTests, workflowPathsToRead, type AdvisorFinding } from "./pipelineAdvisor";
import { tailOf } from "./githubRunReader";
import { failingTestNames } from "./logTail";
import type { ProviderJob, ProviderRun } from "./runGraph";
import { summarizeRunnerSpeed, type RunnerSpeedSummary } from "@/lib/ci/ciKernel";

export const SPEED_WINDOW_DAYS = 7;
const RUN_PAGES = 3;
const JOB_SAMPLES = 120;
const CACHE_MS = 10 * 60_000;
const TIMEOUT_MS = 10_000;

export interface PipelineSpeedReport {
  repository: string;
  generatedAt: string;
  summary: PipelineSpeedSummary;
  /** Runs in the window beyond what was read (older ones are left out, never guessed). */
  truncated: boolean;
  approvalWait: SpeedStat | null;
  /** Replaced runs V19 cancelled in this window (from the audit trail). */
  cancelledByV19: number;
  /** What to change in the workflow files, each with its measured cost (empty when nothing stands out). */
  advice: AdvisorFinding[];
  /** The same repository's tests on the workspace's own V19 runners in this window; null when none passed yet. */
  v19Runner?: RunnerSpeedSummary | null;
}

const cache = new Map<string, { at: number; report: PipelineSpeedReport }>();

async function getJson<T>(path: string, token: string): Promise<T | null> {
  try {
    const res = await fetch(`https://api.github.com${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "v19-pipeline-speed/1.0" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok ? await res.json() as T : null;
  } catch {
    return null;
  }
}

/** A workflow file from the default branch as text; null when unreadable or over 512 KB. */
async function getWorkflowText(repoPath: string, path: string, token: string): Promise<string | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${repoPath}/contents/${path.split("/").map(encodeURIComponent).join("/")}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "v19-pipeline-speed/1.0" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const text = await res.text();
    return text.length <= 512 * 1024 ? text : null;
  } catch {
    return null;
  }
}

/** Test names a job's log reports as failed; empty when the log can't be read. */
async function failingTestsOfJob(repoPath: string, jobId: number, token: string): Promise<string[]> {
  try {
    const res = await fetch(`https://api.github.com/repos/${repoPath}/actions/jobs/${jobId}/logs`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "v19-pipeline-speed/1.0" },
      cache: "no-store",
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok ? failingTestNames(await tailOf(res)) : [];
  } catch {
    return [];
  }
}

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

async function defaultBranchOf(organizationId: string, repository: string): Promise<string | null> {
  const [owner, name] = repository.split("/");
  try {
    const row = await prisma.repository.findFirst({ where: { organizationId, provider: "github", remoteOwner: { equals: owner, mode: "insensitive" }, remoteName: { equals: name, mode: "insensitive" } }, select: { defaultBranch: true } });
    return row?.defaultBranch ?? null;
  } catch {
    return null;
  }
}

export async function readPipelineSpeed(organizationId: string, repository: string, now = new Date(), fresh = false): Promise<{ ok: true; report: PipelineSpeedReport } | { ok: false; error: RunReadError }> {
  const key = `${organizationId}|${repository}`.toLowerCase();
  const hit = cache.get(key);
  if (!fresh && hit && now.getTime() - hit.at < CACHE_MS) return { ok: true, report: hit.report };

  const token = await scopedToken(organizationId, repository);
  if (!token.ok) return token;
  const since = new Date(now.getTime() - SPEED_WINDOW_DAYS * 86_400_000);
  const created = `created=${encodeURIComponent(`>=${since.toISOString().slice(0, 19)}Z`)}`;

  const runs: ProviderRun[] = [];
  let total = 0;
  for (let page = 1; page <= RUN_PAGES; page++) {
    const body = await getJson<{ total_count?: number; workflow_runs?: ProviderRun[] }>(`/repos/${token.path}/actions/runs?per_page=100&page=${page}&${created}`, token.token);
    if (!body) { if (page === 1) return { ok: false, error: "github_unavailable" }; break; }
    total = body.total_count ?? total;
    runs.push(...(body.workflow_runs ?? []));
    if ((body.workflow_runs ?? []).length < 100) break;
  }

  const finished = runs.filter((r) => r.status === "completed" && r.conclusion !== "skipped").slice(0, JOB_SAMPLES);
  const jobs = await mapLimited(finished, 8, async (run) => {
    // Re-run runs are read with every attempt so the advisor can see jobs that failed and then passed.
    const filter = (run.run_attempt ?? 1) > 1 ? "all" : "latest";
    const body = await getJson<{ jobs?: ProviderJob[] }>(`/repos/${token.path}/actions/runs/${run.id}/jobs?per_page=100&filter=${filter}`, token.token);
    return [run.id, body?.jobs ?? null] as const;
  });
  const jobsByRun = new Map<number, ProviderJob[] | null>(jobs);
  // Only runs whose jobs were read count as measured; the rest still count for replaced-run checks.
  const samples: SpeedSample[] = runs.map((run) => ({ run, jobs: jobsByRun.get(run.id) ?? null }));
  const defaultBranch = await defaultBranchOf(organizationId, repository);
  const summary = summarizePipelineSpeed({ samples, windowDays: SPEED_WINDOW_DAYS, defaultBranch });
  const paths = workflowPathsToRead(samples);
  const texts = await Promise.all(paths.map((path) => getWorkflowText(token.path, path, token.token)));
  const [owner, name] = repository.split("/");
  const runnerJobs = await Promise.resolve().then(() => prisma.ciJob.findMany({
    where: { organizationId, owner: { equals: owner, mode: "insensitive" }, name: { equals: name, mode: "insensitive" }, status: "succeeded", finishedAt: { gte: since } },
    orderBy: { finishedAt: "desc" }, take: 500,
    select: { status: true, createdAt: true, claimedAt: true, finishedAt: true, durationMs: true, githubDurationMs: true },
  })).catch(() => []);
  const v19Runner = summarizeRunnerSpeed(runnerJobs);
  const rawAdvice = adviseFromRuns({ samples, windowDays: SPEED_WINDOW_DAYS, defaultBranch, workflowFiles: Object.fromEntries(paths.map((p, i) => [p, texts[i]])), v19Runner });
  // For flaky jobs, read the failed attempts' logs (at most 9 in all) for the test names they report.
  let logBudget = 9;
  const advice = await Promise.all(rawAdvice.map(async (f) => {
    const ids = (f.failedJobIds ?? []).slice(0, Math.max(0, logBudget));
    logBudget -= ids.length;
    const tests = await Promise.all(ids.map((id) => failingTestsOfJob(token.path, id, token.token)));
    return withFlakyTests(f, tests);
  }));

  const [approvals, cancelled] = await Promise.all([
    prisma.agentGatewayRequest.findMany({
      where: { organizationId, target: { startsWith: `${repository}@`, mode: "insensitive" }, createdAt: { gte: since }, decidedAt: { not: null } },
      take: 2000,
      select: { createdAt: true, decidedAt: true },
    }).catch(() => []),
    prisma.auditEvent.count({
      where: { organizationId, kind: "pipeline_run.cancel", subjectId: { startsWith: `${repository}#`, mode: "insensitive" }, summary: { contains: "a newer run replaced it" }, createdAt: { gte: since } },
    }).catch(() => 0),
  ]);

  const report: PipelineSpeedReport = {
    repository,
    generatedAt: now.toISOString(),
    summary,
    truncated: total > runs.length,
    approvalWait: approvalWait(approvals),
    cancelledByV19: cancelled,
    advice,
    v19Runner,
  };
  if (cache.size > 200) cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: now.getTime(), report });
  return { ok: true, report };
}

/** Cancels every run a newer run of the same workflow and branch already replaced (re-checked now). */
export async function cancelSupersededRuns(input: { organizationId: string; userId: string; repository: string }): Promise<{ ok: true; cancelled: number; skipped: number } | { ok: false; error: RunReadError }> {
  const read = await readPipelineSpeed(input.organizationId, input.repository, new Date(), true);
  if (!read.ok) return read;
  let cancelled = 0, skipped = 0;
  for (const c of read.report.summary.cancelCandidates.slice(0, 20)) {
    const res = await controlRun({ organizationId: input.organizationId, userId: input.userId, repository: input.repository, runId: c.runId, action: "cancel", reason: "superseded" });
    if (res.ok) cancelled += 1; else skipped += 1;
  }
  cache.delete(`${input.organizationId}|${input.repository}`.toLowerCase());
  return { ok: true, cancelled, skipped };
}

/* ─────────────── automatic cancel ─────────────── */

const repoKey = (fullName: string) => fullName.toLowerCase();

export async function readAutoCancel(organizationId: string, repository: string): Promise<boolean> {
  try {
    return Boolean(await prisma.pipelineAutoCancel.findUnique({ where: { organizationId_repositoryFullName: { organizationId, repositoryFullName: repoKey(repository) } }, select: { id: true } }));
  } catch {
    return false;
  }
}

/** Switch automatic cancel on or off for one repository the workspace connected. Owners/admins (checked by the route); audited. */
export async function setAutoCancel(input: { organizationId: string; userId: string; repository: string; enabled: boolean }): Promise<{ ok: true; enabled: boolean } | { ok: false; error: RunReadError }> {
  const token = await scopedToken(input.organizationId, input.repository);
  if (!token.ok && (token.error === "invalid_repository" || token.error === "repository_not_in_workspace")) return token;
  const where = { organizationId_repositoryFullName: { organizationId: input.organizationId, repositoryFullName: repoKey(input.repository) } };
  if (input.enabled) {
    await prisma.pipelineAutoCancel.upsert({ where, create: { organizationId: input.organizationId, repositoryFullName: repoKey(input.repository), enabledByUserId: input.userId }, update: { enabledByUserId: input.userId } });
  } else {
    await prisma.pipelineAutoCancel.deleteMany({ where: { organizationId: input.organizationId, repositoryFullName: repoKey(input.repository) } });
  }
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: input.enabled ? "pipeline_speed.auto_cancel_on" : "pipeline_speed.auto_cancel_off",
      subjectKind: "repository",
      subjectId: input.repository,
      summary: input.enabled ? `Turned on automatic cancel of replaced runs for ${input.repository}` : `Turned off automatic cancel of replaced runs for ${input.repository}`,
      actorUserId: input.userId,
    });
  } catch { /* best-effort */ }
  return { ok: true, enabled: input.enabled };
}

interface WorkflowRunPayload {
  action?: unknown;
  installation?: { id?: unknown };
  repository?: { full_name?: unknown; default_branch?: unknown };
  workflow_run?: ProviderRun & { workflow_id?: number };
}

/**
 * GitHub webhook (workflow_run "requested"): when a repository has automatic cancel on, cancel
 * the older active runs this new run replaces. Acts as the person who switched it on, only while
 * they are still an owner or admin; otherwise it pauses and says so in the audit trail.
 */
export async function handleAutoCancelDelivery(eventKind: string, payload: unknown): Promise<Array<{ organizationId: string; cancelled: number; outcome: string }>> {
  if (eventKind !== "workflow_run") return [];
  const p = (payload && typeof payload === "object" ? payload : {}) as WorkflowRunPayload;
  const run = p.workflow_run;
  const fullName = typeof p.repository?.full_name === "string" ? p.repository.full_name : null;
  const installationId = typeof p.installation?.id === "number" ? String(p.installation.id) : null;
  if (p.action !== "requested" || !run || !fullName || !installationId || typeof run.workflow_id !== "number" || !run.head_branch || !run.event) return [];

  const settings = await prisma.pipelineAutoCancel.findMany({ where: { repositoryFullName: repoKey(fullName) }, take: 20 });
  if (!settings.length) return [];
  const installs = new Set((await prisma.gitHubInstallation.findMany({ where: { githubInstallationId: installationId, status: "active", revokedAt: null, suspendedAt: null }, select: { organizationId: true }, take: 20 })).map((i) => i.organizationId));
  const defaultBranch = typeof p.repository?.default_branch === "string" ? p.repository.default_branch : null;
  const results: Array<{ organizationId: string; cancelled: number; outcome: string }> = [];

  for (const setting of settings) {
    if (!installs.has(setting.organizationId)) continue;
    if (!await authorizedForOrganization(setting.enabledByUserId, setting.organizationId, true).catch(() => false)) {
      try {
        await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: setting.organizationId, kind: "pipeline_speed.auto_cancel_paused", subjectKind: "repository", subjectId: fullName, summary: `Automatic cancel for ${fullName} is paused: the person who turned it on is no longer an owner or admin. An owner or admin can turn it on again.`, actorUserId: setting.enabledByUserId });
      } catch { /* best-effort */ }
      results.push({ organizationId: setting.organizationId, cancelled: 0, outcome: "enabler_not_admin" });
      continue;
    }
    const token = await scopedToken(setting.organizationId, fullName);
    if (!token.ok) { results.push({ organizationId: setting.organizationId, cancelled: 0, outcome: token.error }); continue; }
    const query = `branch=${encodeURIComponent(run.head_branch)}&event=${encodeURIComponent(run.event)}&per_page=30&exclude_pull_requests=true`;
    const [queued, inProgress] = await Promise.all(["queued", "in_progress"].map((status) =>
      getJson<{ workflow_runs?: ProviderRun[] }>(`/repos/${token.path}/actions/workflows/${run.workflow_id}/runs?${query}&status=${status}`, token.token)));
    const active = [...(queued?.workflow_runs ?? []), ...(inProgress?.workflow_runs ?? [])];
    let cancelled = 0;
    for (const target of autoCancelTargets({ trigger: run, activeRuns: active, defaultBranch }).slice(0, 10)) {
      const res = await controlRun({ organizationId: setting.organizationId, userId: setting.enabledByUserId, repository: fullName, runId: target.id, action: "cancel", reason: "superseded_auto" });
      if (res.ok) cancelled += 1;
    }
    results.push({ organizationId: setting.organizationId, cancelled, outcome: "checked" });
  }
  return results;
}
