import "server-only";

import { prisma } from "@/lib/db";
import { sloPolicyFor } from "./errorBudgetPolicy";
import { readErrorBudget } from "./sloSampleStore";

/** At most this many environments are read; the rest are counted. */
export const MAX_SLO_ENVIRONMENTS = 50;

export interface SloEnvironmentHealth {
  environment: string; tier: string; target: number; windowDays: number; gate: boolean;
  verdict: "healthy" | "burning_fast" | "exhausted" | "no_data" | "unavailable"; deploysBlocked: boolean;
  services: Array<{ service: string; availability: number; remainingBudget: number; remainingBudgetPercent: number | null; burnRate: number | null; lastHourBurnRate: number | null; verdict: string; totalRequests: number; lastResetAt: string | null }>;
  resets: Array<{ service: string; resetAt: string; reason: string }>;
}

/** Share of the window's budget left, -100 and below meaning spent twice over; null with no traffic. */
export function budgetPercent(remaining: number, budget: number): number | null {
  return budget > 0 ? Math.round((remaining / budget) * 1000) / 10 : null;
}

/**
 * Every SLO environment's error budget, worst first. An environment whose samples can't be read shows as
 * "unavailable" rather than being left out, so a dashboard never looks healthier than it is. Null when the
 * environments themselves can't be read.
 */
export async function readSloHealth(organizationId: string, now: Date): Promise<{ environments: SloEnvironmentHealth[]; truncated: number } | null> {
  let rows: Array<{ id: string; slug: string; tier: string; tags: string[] }>;
  try {
    rows = await prisma.environment.findMany({ where: { organizationId }, orderBy: { slug: "asc" }, take: 500, select: { id: true, slug: true, tier: true, tags: true } });
  } catch {
    return null;
  }
  const withSlo = rows.filter((r) => sloPolicyFor(r.tags));
  const environments: SloEnvironmentHealth[] = [];
  for (const env of withSlo.slice(0, MAX_SLO_ENVIRONMENTS)) {
    const policy = sloPolicyFor(env.tags)!;
    const budget = await readErrorBudget(organizationId, env, now);
    const base = { environment: env.slug, tier: env.tier, target: policy.target, windowDays: policy.windowDays, gate: policy.gate };
    if (!budget) { environments.push({ ...base, verdict: "unavailable", deploysBlocked: false, services: [], resets: [] }); continue; }
    const { evaluation, resets } = budget;
    const lastReset = (service: string) => resets.find((r) => r.service === service || r.service === "*")?.resetAt.toISOString() ?? null;
    environments.push({
      ...base, verdict: evaluation.verdict, deploysBlocked: policy.gate && env.tier === "prod" && evaluation.verdict === "exhausted",
      services: evaluation.services.map((s) => ({ service: s.service, availability: s.report.observedAvailability, remainingBudget: s.report.remainingBudget, remainingBudgetPercent: budgetPercent(s.report.remainingBudget, s.report.budgetFailures), burnRate: Number.isFinite(s.report.burnRate) ? s.report.burnRate : null, lastHourBurnRate: s.lastHourBurnRate, verdict: s.report.verdict, totalRequests: s.report.totalRequests, lastResetAt: lastReset(s.service) })),
      resets: resets.slice(0, 20).map((r) => ({ service: r.service, resetAt: r.resetAt.toISOString(), reason: r.reason })),
    });
  }
  const rank = { exhausted: 0, unavailable: 1, burning_fast: 2, healthy: 3, no_data: 4 } as const;
  environments.sort((a, b) => rank[a.verdict] - rank[b.verdict] || a.environment.localeCompare(b.environment));
  return { environments, truncated: Math.max(0, withSlo.length - MAX_SLO_ENVIRONMENTS) };
}
