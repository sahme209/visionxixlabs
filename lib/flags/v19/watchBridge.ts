import "server-only";

import { prisma } from "@/lib/db";
import { MAX_SERVICES } from "@/lib/watch/watchKernel";
import { hostingTraffic, releasesAt } from "@/lib/watch/watchStore";
import { judgeFlagRollout, type FlagServiceEvidence } from "./flagHealth";
import { revertFlipAutomatically } from "./flagStore";

const DAY = 86_400_000;
const MAX_FLIPS = 100;

/**
 * V19 Watch → V19 Flags. Every 5 minutes (from /api/cron/v19-flags), each flag change that is turning a flag on
 * with automatic revert, and is rolling out or inside its watch window after the last step, is judged on the V19
 * Watch services in its environment (lib/flags/v19/flagHealth.ts). A failing verdict turns the flag back to what
 * it served before, as V19, through the same path as POST /api/v1/flags/signals. Environments with no Watch
 * service are skipped: there the signal can only come from the customer's own monitoring.
 */
export async function watchFlagRollouts(now = new Date(), deadline?: AbortSignal): Promise<{ judged: number; reverted: number }> {
  const flips = await prisma.v19FlagFlip.findMany({
    where: {
      autoRevert: true, enabled: true, currentStep: { gte: 0 }, startedAt: { not: null },
      OR: [{ status: "rolling_out" }, { status: "applied", nextStepAt: { gt: now } }],
    },
    orderBy: { startedAt: "asc" }, take: MAX_FLIPS,
    select: { id: true, organizationId: true, environmentId: true, startedAt: true },
  });
  const servicesByEnv = new Map<string, Awaited<ReturnType<typeof servicesIn>>>();
  let judged = 0, reverted = 0;
  for (const flip of flips) {
    if (deadline?.aborted) break;
    const key = `${flip.organizationId}:${flip.environmentId}`;
    if (!servicesByEnv.has(key)) servicesByEnv.set(key, await servicesIn(flip.organizationId, flip.environmentId).catch(() => []));
    const services = servicesByEnv.get(key)!;
    if (!services.length || !flip.startedAt) continue;
    try {
      const evidence = await Promise.all(services.map((s) => evidenceFor(s, flip.startedAt!, now)));
      judged++;
      const judgement = judgeFlagRollout(evidence);
      if (judgement.revert && await revertFlipAutomatically(flip.id, judgement.reasons, "V19 Watch", now)) reverted++;
    } catch { /* one flag change never stops the others */ }
  }
  return { judged, reverted };
}

function servicesIn(organizationId: string, environmentId: string) {
  return prisma.watchService.findMany({
    where: { organizationId, environmentId }, take: MAX_SERVICES,
    select: { id: true, organizationId: true, name: true, environmentId: true, repositoryFullName: true, hostingAppId: true },
  });
}

type ServiceRow = Awaited<ReturnType<typeof servicesIn>>[number];

async function evidenceFor(s: ServiceRow, startedAt: Date, now: Date): Promise<FlagServiceEvidence> {
  const select = { at: true, checkId: true, ok: true, latencyMs: true } as const;
  const dayBefore = new Date(startedAt.getTime() - DAY);
  const [release, probesSince, probesBefore, trafficSince, trafficBefore] = await Promise.all([
    releasesAt(s.organizationId, s.environmentId, s.repositoryFullName, now).then((r) => r.current, () => null),
    prisma.watchSample.findMany({ where: { serviceId: s.id, at: { gte: startedAt, lte: now } }, orderBy: { at: "asc" }, take: 2_000, select }),
    prisma.watchSample.findMany({ where: { serviceId: s.id, at: { gte: dayBefore, lt: startedAt } }, orderBy: { at: "desc" }, take: 300, select }),
    s.hostingAppId ? hostingTraffic(s.organizationId, s.hostingAppId, s.environmentId, startedAt, now) : Promise.resolve(null),
    s.hostingAppId ? hostingTraffic(s.organizationId, s.hostingAppId, s.environmentId, dayBefore, startedAt) : Promise.resolve(null),
  ]);
  return { service: s.name, releasedAfterStart: Boolean(release && release.liveSince > startedAt), probesSince, probesBefore, trafficSince, trafficBefore };
}
