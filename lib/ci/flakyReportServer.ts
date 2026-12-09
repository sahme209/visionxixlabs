import "server-only";

import { prisma } from "@/lib/db";
import { FLAKY_READ_LIMIT, FLAKY_WINDOW_DAYS, flakyReport, type FlakyReport } from "./flakyReport";

const FINISHED = ["succeeded", "failed", "timed_out"];

/**
 * The workspace's flaky-test report for the last 30 days, optionally for one repository ("owner/name"). Two reads:
 * finished commits counted per repository, and the passed jobs that needed more than one attempt (the only ones
 * that can be flaky), newest first, at most FLAKY_READ_LIMIT. Throws when the database can't be read; callers
 * decide how to say so (never as an empty report).
 */
export async function readFlakyReport(organizationId: string, repository?: { owner: string; name: string }, now: Date = new Date()): Promise<FlakyReport> {
  const since = new Date(now.getTime() - FLAKY_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const repo = repository
    ? { owner: { equals: repository.owner, mode: "insensitive" as const }, name: { equals: repository.name, mode: "insensitive" as const } }
    : {};
  const [finished, retried] = await Promise.all([
    prisma.ciJob.groupBy({ by: ["owner", "name"], where: { organizationId, ...repo, status: { in: FINISHED }, finishedAt: { gte: since } }, _count: { _all: true } }),
    prisma.ciJob.findMany({
      where: { organizationId, ...repo, status: "succeeded", attempt: { gt: 1 }, finishedAt: { gte: since } },
      orderBy: { finishedAt: "desc" },
      take: FLAKY_READ_LIMIT,
      select: { owner: true, name: true, commitSha: true, status: true, attempt: true, attempts: true, finishedAt: true },
    }),
  ]);
  return flakyReport(
    finished.map((row) => ({ owner: row.owner, name: row.name, count: row._count._all })),
    retried,
    { capped: retried.length >= FLAKY_READ_LIMIT },
  );
}
