import "server-only";

import { prisma } from "@/lib/db";
import { sloPolicyFor } from "./errorBudgetPolicy";
import { recordSloSamples } from "./sloSampleStore";
import { AUTO_SLO_HOURS, HOUR_MS, autoServiceName, hourStartOf, hourlyCounts, type TrafficMinute } from "./autoSamples";

/** Pass budget: the Watch cron has 300 s and runs checks first. */
const BUDGET_MS = 45_000;

export interface AutoSloResult { environments: number; recorded: number; failed: number; deferred: number }

async function trafficFor(organizationId: string, appId: string, environmentId: string, from: Date, to: Date): Promise<TrafficMinute[] | null> {
  const targets = await prisma.hostingTarget.findMany({ where: { organizationId, appId, environmentId }, select: { serverId: true, slot: true } });
  if (!targets.length) return null;
  return prisma.hostingSlotSample.findMany({ where: { organizationId, OR: targets, at: { gte: from, lte: to } }, select: { at: true, requests: true, status5xx: true }, take: 20_000 });
}

/**
 * Feed every SLO-tagged environment's error budget from its V19 Watch services. Per-environment isolation:
 * one environment that fails to read or write never stops the others. Recording goes through recordSloSamples,
 * so the fast-burn rollback alert and the "never lower failures" rule apply exactly as for posted samples.
 */
export async function syncAutoSlo(now: Date = new Date()): Promise<AutoSloResult> {
  const started = Date.now();
  const services = await prisma.watchService.findMany({ select: { id: true, organizationId: true, name: true, environmentId: true, hostingAppId: true }, take: 2_000 });
  const envIds = [...new Set(services.map((s) => s.environmentId))];
  const envs = envIds.length ? await prisma.environment.findMany({ where: { id: { in: envIds } }, select: { id: true, organizationId: true, slug: true, tags: true } }) : [];
  const sloEnvs = envs.filter((e) => sloPolicyFor(e.tags));
  const from = new Date(hourStartOf(now).getTime() - (AUTO_SLO_HOURS - 1) * HOUR_MS);
  const result: AutoSloResult = { environments: 0, recorded: 0, failed: 0, deferred: 0 };
  for (const env of sloEnvs.sort(() => Math.random() - 0.5)) {
    if (Date.now() - started > BUDGET_MS) { result.deferred++; continue; }
    try {
      const own = services.filter((s) => s.environmentId === env.id && s.organizationId === env.organizationId);
      const samples = [];
      for (const s of own) {
        const [checks, traffic] = await Promise.all([
          prisma.watchSample.findMany({ where: { organizationId: env.organizationId, serviceId: s.id, at: { gte: from, lte: now } }, select: { at: true, ok: true }, take: 5_000 }),
          s.hostingAppId ? trafficFor(env.organizationId, s.hostingAppId, env.id, from, now) : Promise.resolve(null),
        ]);
        for (const h of hourlyCounts({ now, checks, traffic })) samples.push({ service: autoServiceName(s.name), hourStart: h.hourStart, good: h.good, total: h.total });
      }
      if (!samples.length) continue;
      const r = await recordSloSamples({ organizationId: env.organizationId, environmentSlug: env.slug, samples, now });
      if (r.ok) { result.environments++; result.recorded += r.data.recorded; } else result.failed++;
    } catch {
      result.failed++;
    }
  }
  return result;
}
