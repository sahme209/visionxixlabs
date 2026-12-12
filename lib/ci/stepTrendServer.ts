import "server-only";

import { prisma } from "@/lib/db";
import { STEP_TREND_READ_LIMIT, STEP_TREND_WINDOW_DAYS, slowStepReport, type SlowStepReport, type TrendJob } from "./stepTrend";

/**
 * The passed test jobs of the last 30 days (newest first, at most STEP_TREND_READ_LIMIT), for the whole workspace or
 * one repository. Throws when the database can't be read; callers decide how to say so (never as "nothing slower").
 */
export async function readTrendJobs(organizationId: string, repository?: { owner: string; name: string }, now: Date = new Date()): Promise<{ jobs: TrendJob[]; capped: boolean }> {
  const since = new Date(now.getTime() - STEP_TREND_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const repo = repository
    ? { owner: { equals: repository.owner, mode: "insensitive" as const }, name: { equals: repository.name, mode: "insensitive" as const } }
    : {};
  const jobs = await prisma.ciJob.findMany({
    where: { organizationId, ...repo, status: "succeeded", finishedAt: { gte: since } },
    orderBy: { finishedAt: "desc" },
    take: STEP_TREND_READ_LIMIT,
    select: { owner: true, name: true, commitSha: true, finishedAt: true, steps: true },
  });
  return { jobs, capped: jobs.length >= STEP_TREND_READ_LIMIT };
}

export async function readSlowStepReport(organizationId: string, now: Date = new Date()): Promise<SlowStepReport> {
  const { jobs, capped } = await readTrendJobs(organizationId, undefined, now);
  return slowStepReport(jobs, { capped });
}
