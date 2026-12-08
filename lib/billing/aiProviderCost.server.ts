/**
 * AI provider cost — what V19 pays the model providers, read live from
 * AiCallLog for one workspace and one UTC calendar month.
 *
 * INTERNAL ONLY. This is never the customer's charge: the customer is
 * charged from UsageEvent, which rebuildUsageSummary rolls into
 * WorkspaceUsageSummary (aiCostCents / totalCostCents). Use this for
 * margin and operator views, and label it "provider cost".
 *
 * Calls are summed in the database by model, so there is no row cap.
 */

import "server-only";

import { prisma } from "@/lib/db";
import { rollupAiCallCost } from "@/lib/billing/aiCallCostAttribution";

export interface MonthPeriod {
  key: string;
  start: Date;
  end: Date;
}

/** UTC calendar month containing `at`, shifted by `offset` months. */
export function monthPeriod(at: Date, offset = 0): MonthPeriod {
  const start = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + offset, 1));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  const key = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, "0")}`;
  return { key, start, end };
}

export interface ProviderCost {
  periodMonth: string;
  /** Provider cost in cents for calls with a model, tokens and a rate row. */
  providerCostCents: number;
  /** Calls that were priced. */
  pricedCalls: number;
  /** All calls in the month, priced or not. */
  totalCalls: number;
}

export async function providerCostForMonth(orgId: string, at: Date = new Date()): Promise<ProviderCost> {
  const period = monthPeriod(at);
  const groups = await prisma.aiCallLog.groupBy({
    by: ["model"],
    where: { organizationId: orgId, startedAt: { gte: period.start, lt: period.end } },
    _sum: { promptTokens: true, completionTokens: true },
    _count: { _all: true },
  });
  const cost = await rollupAiCallCost(
    groups.map((g) => ({ model: g.model, promptTokens: g._sum.promptTokens, completionTokens: g._sum.completionTokens })),
  );
  const priced = new Set(cost.perModel.map((m) => m.modelId));
  let pricedCalls = 0;
  let totalCalls = 0;
  for (const g of groups) {
    totalCalls += g._count._all;
    if (g.model && priced.has(g.model)) pricedCalls += g._count._all;
  }
  return { periodMonth: period.key, providerCostCents: cost.totalCents, pricedCalls, totalCalls };
}
