import "server-only";

import { prisma } from "@/lib/db";
import type { RwData, RwStepReport } from "./runway";

/**
 * Reads the last day of test runs and the workspace's runners for the Runway picture on Control → Runners.
 * Returns null when the read fails, so the page shows the rest without it.
 */
const DAY = 24 * 60 * 60_000;

function stepReports(input: unknown): RwStepReport[] {
  if (!Array.isArray(input)) return [];
  return input.flatMap((item) => {
    const s = item as { name?: unknown; status?: unknown; durationMs?: unknown } | null;
    return s && typeof s.name === "string" && typeof s.status === "string" ? [{ name: s.name, status: s.status, durationMs: typeof s.durationMs === "number" && Number.isFinite(s.durationMs) ? s.durationMs : null }] : [];
  });
}

function pipelineStepNames(pipeline: unknown): string[] {
  const steps = (pipeline as { steps?: unknown } | null)?.steps;
  return Array.isArray(steps) ? steps.flatMap((step) => (typeof (step as { name?: unknown })?.name === "string" ? [(step as { name: string }).name] : [])) : [];
}

export async function readRunway(organizationId: string, now: Date = new Date()): Promise<RwData | null> {
  const from = new Date(now.getTime() - DAY);
  try {
    const [jobs, servers] = await Promise.all([
      prisma.ciJob.findMany({
        where: { organizationId, OR: [{ createdAt: { gte: from } }, { finishedAt: { gte: from } }, { status: { in: ["queued", "running"] } }] },
        orderBy: { createdAt: "desc" }, take: 200,
        select: { id: true, owner: true, name: true, commitSha: true, ref: true, prNumber: true, event: true, status: true, serverId: true, createdAt: true, claimedAt: true, finishedAt: true, reason: true, statusPosted: true, githubDurationMs: true, steps: true, pipeline: true },
      }),
      prisma.hostingServer.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: 60, select: { id: true, name: true, status: true, ciEnabled: true, ciScope: true } }),
    ]);
    return {
      jobs: jobs.map(({ pipeline, steps, createdAt, claimedAt, finishedAt, ...job }) => ({
        ...job, createdAt: createdAt.toISOString(), claimedAt: claimedAt?.toISOString() ?? null, finishedAt: finishedAt?.toISOString() ?? null,
        steps: stepReports(steps), pipelineSteps: pipelineStepNames(pipeline),
      })),
      runners: servers.map((s) => ({ id: s.id, name: s.name, enabled: s.ciEnabled && s.status !== "revoked", scope: s.ciScope })),
    };
  } catch {
    return null;
  }
}
