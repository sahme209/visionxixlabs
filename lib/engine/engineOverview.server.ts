import "server-only";

import vercelConfig from "@/vercel.json";
import { prisma } from "@/lib/db";
import { engineJobView, engineVerdict, sortEngineJobs, type EngineJobView, type EngineRun } from "./engineStatus";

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

export async function readEngineOverview(now = new Date()): Promise<EngineOverview> {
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
  const views = sortEngineJobs(jobs.map((j, i) => engineJobView({ ...j, notWired: NOT_WIRED[j.path] }, runsByJob[i], now)));
  return { generatedAt: now.toISOString(), verdict: engineVerdict(views), jobs: views, recorded };
}
