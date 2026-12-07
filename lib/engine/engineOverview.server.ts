import "server-only";

import vercelConfig from "@/vercel.json";
import { prisma } from "@/lib/db";
import { loadAppEnv } from "@/lib/config/env";
import { engineJobView, engineVerdict, sortEngineJobs, type EngineJobView, type EngineRun } from "./engineStatus";
import {
  ENGINE_RECOVERY_ACTION, ENGINE_RECOVERY_RESULT_ACTION, RECOVERY_SAFE,
  planEngineRecovery, recoveryLine, rerunConfigured, type RecoveryTry,
} from "./engineRecovery";

/**
 * Scheduled paths the scheduler cannot start: Vercel Cron sends GET, and these routes answer only
 * POST. Listed so the Engine page says so plainly instead of calling them "never ran".
 */
export const NOT_WIRED: Readonly<Record<string, string>> = {
  "/api/cloud-operator/run-recurring": "Never runs on schedule: the route answers only POST, and the scheduler sends GET.",
};

export interface EngineOverview {
  generatedAt: string;
  verdict: ReturnType<typeof engineVerdict>;
  jobs: EngineJobView[];
  /** False when the run table could not be read (for example before its migration is applied). */
  recorded: boolean;
}

export function scheduledJobs(): Array<{ path: string; schedule: string }> {
  const crons = (vercelConfig as { crons?: Array<{ path: string; schedule: string }> }).crons ?? [];
  const seen = new Set<string>();
  return crons.filter((c) => (seen.has(c.path) ? false : (seen.add(c.path), true)));
}

/**
 * Adds, to each stuck job, the sentence saying what the ops watchdog is doing about it by itself
 * (re-runs tried, the last answer, the next try). Read from the watchdog's own audit records; if they
 * can't be read the jobs are returned unchanged rather than with a guess.
 */
async function withRecovery(jobs: EngineJobView[], now: Date): Promise<EngineJobView[]> {
  const since = new Date(now.getTime() - 24 * 60 * 60_000);
  let rows: Array<{ action: string; createdAt: Date; metadata: unknown }>;
  try {
    rows = await prisma.auditLog.findMany({
      where: { action: { in: [ENGINE_RECOVERY_ACTION, ENGINE_RECOVERY_RESULT_ACTION] }, createdAt: { gte: since } },
      select: { action: true, createdAt: true, metadata: true },
      orderBy: { createdAt: "asc" },
      take: 1000,
    });
  } catch {
    return jobs;
  }
  const attempts = new Map<string, Date[]>();
  const last = new Map<string, RecoveryTry & { attempt: unknown }>();
  for (const r of rows) {
    const m = (r.metadata ?? {}) as { job?: unknown; attempt?: unknown; outcome?: unknown };
    if (typeof m.job !== "string") continue;
    if (r.action === ENGINE_RECOVERY_ACTION) {
      attempts.set(m.job, [...(attempts.get(m.job) ?? []), r.createdAt]);
      last.set(m.job, { at: r.createdAt, outcome: null, attempt: m.attempt });
    } else {
      const l = last.get(m.job);
      if (l && l.attempt === m.attempt && typeof m.outcome === "string") l.outcome = m.outcome;
    }
  }
  const canRerun = rerunConfigured(process.env.CRON_SECRET, loadAppEnv().appUrl);
  const decisions = new Map(
    planEngineRecovery(jobs, attempts, now, canRerun ? RECOVERY_SAFE : new Set()).map((d) => [d.job.path, d]),
  );
  return jobs.map((j) => {
    const line = recoveryLine(decisions.get(j.path), last.get(j.path) ?? null, now, canRerun);
    return line ? { ...j, recovery: line } : j;
  });
}

export async function readEngineOverview(now = new Date(), opts: { recovery?: boolean } = {}): Promise<EngineOverview> {
  const jobs = scheduledJobs();
  let recorded = true;
  const runsByJob = await Promise.all(jobs.map(async (j) => {
    try {
      const rows = await prisma.engineJobRun.findMany({
        where: { job: j.path },
        orderBy: { startedAt: "desc" },
        take: 12,
        select: { startedAt: true, finishedAt: true, outcome: true, durationMs: true, note: true },
      });
      return rows.map((r) => ({ ...r, outcome: (r.outcome === "ok" || r.outcome === "failed" ? r.outcome : "running") as EngineRun["outcome"] }));
    } catch {
      recorded = false;
      return [] as EngineRun[];
    }
  }));
  let views = sortEngineJobs(jobs.map((j, i) => engineJobView({ ...j, notWired: NOT_WIRED[j.path] }, runsByJob[i], now)));
  if (opts.recovery && recorded) views = await withRecovery(views, now);
  return { generatedAt: now.toISOString(), verdict: engineVerdict(views), jobs: views, recorded };
}
