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
import { approvalWait, summarizePipelineSpeed, type PipelineSpeedSummary, type SpeedSample, type SpeedStat } from "./pipelineSpeed";
import { controlRun } from "./runControl";
import type { ProviderJob, ProviderRun } from "./runGraph";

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
    const body = await getJson<{ jobs?: ProviderJob[] }>(`/repos/${token.path}/actions/runs/${run.id}/jobs?per_page=100&filter=latest`, token.token);
    return [run.id, body?.jobs ?? null] as const;
  });
  const jobsByRun = new Map<number, ProviderJob[] | null>(jobs);
  // Only runs whose jobs were read count as measured; the rest still count for replaced-run checks.
  const samples: SpeedSample[] = runs.map((run) => ({ run, jobs: jobsByRun.get(run.id) ?? null }));
  const summary = summarizePipelineSpeed({ samples, windowDays: SPEED_WINDOW_DAYS, defaultBranch: await defaultBranchOf(organizationId, repository) });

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
