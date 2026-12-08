/**
 * AI cost rollup — the body of /api/cron/ai-cost-rollup.
 *
 * Rebuilds each active workspace's WorkspaceUsageSummary AI figures
 * for a CALENDAR month (UTC) from AiCallLog. Rules:
 *
 *   · The month's calls are summed in the database (groupBy model), so
 *     there is no row cap that could quietly drop calls, and nothing
 *     from before the 1st of the month lands in this month's row.
 *   · On the 1st and 2nd of a month the previous month is rebuilt too,
 *     so calls made after the last daily run of that month still count.
 *   · One workspace failing never stops the others; a time budget
 *     leaves the rest for the next run (reported as deferred).
 */

import "server-only";

import { prisma } from "@/lib/db";
import { rollupAiCallCost } from "@/lib/billing/aiCallCostAttribution";
import { applyMargin } from "@/lib/billing/aiBillingMargin";

const ACTIVE_WINDOW_MS = 25 * 60 * 60 * 1000;
const DEFAULT_BUDGET_MS = 270_000;

export interface MonthPeriod {
  key: string;
  start: Date;
  end: Date;
}

export function monthPeriod(year: number, monthIndex: number): MonthPeriod {
  const start = new Date(Date.UTC(year, monthIndex, 1));
  const end = new Date(Date.UTC(year, monthIndex + 1, 1));
  const key = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, "0")}`;
  return { key, start, end };
}

/** Months to rebuild at `now`: this month, plus last month on the 1st and 2nd. */
export function periodsToRebuild(now: Date): MonthPeriod[] {
  const current = monthPeriod(now.getUTCFullYear(), now.getUTCMonth());
  if (now.getUTCDate() > 2) return [current];
  return [current, monthPeriod(now.getUTCFullYear(), now.getUTCMonth() - 1)];
}

export interface AiCostRollupResult {
  periods: string[];
  activeWorkspaces: number;
  rolledUp: number;
  errored: number;
  deferred: number;
  migrationPending?: true;
}

async function rollupWorkspaceMonth(orgId: string, period: MonthPeriod, now: Date): Promise<void> {
  const groups = await prisma.aiCallLog.groupBy({
    by: ["model"],
    where: { organizationId: orgId, startedAt: { gte: period.start, lt: period.end } },
    _sum: { promptTokens: true, completionTokens: true },
    _count: { _all: true },
  });

  const rows = groups.map((g) => ({
    model: g.model,
    promptTokens: g._sum.promptTokens,
    completionTokens: g._sum.completionTokens,
  }));
  const cost = await rollupAiCallCost(rows);
  const pricedModels = new Set(cost.perModel.map((m) => m.modelId));

  let inputTokens = BigInt(0);
  let outputTokens = BigInt(0);
  let attributedCalls = 0;
  for (const g of groups) {
    inputTokens += BigInt(g._sum.promptTokens ?? 0);
    outputTokens += BigInt(g._sum.completionTokens ?? 0);
    if (g.model && pricedModels.has(g.model)) attributedCalls += g._count._all;
  }

  const fields = {
    totalCostCents: applyMargin(cost.totalCents),
    aiCostCents: cost.totalCents,
    aiInvocationCount: attributedCalls,
    aiInputTokens: inputTokens,
    aiOutputTokens: outputTokens,
    lastRebuiltAt: now,
  };
  await prisma.workspaceUsageSummary.upsert({
    where: { organizationId_periodMonth: { organizationId: orgId, periodMonth: period.key } },
    create: { organizationId: orgId, periodMonth: period.key, ...fields },
    update: fields,
  });
}

export async function runAiCostRollup(opts: { clock?: () => number; budgetMs?: number } = {}): Promise<AiCostRollupResult> {
  const clock = opts.clock ?? Date.now;
  const budgetMs = opts.budgetMs ?? DEFAULT_BUDGET_MS;
  const startedAt = clock();
  const now = new Date(startedAt);
  const periods = periodsToRebuild(now);

  let grouped: Array<{ organizationId: string | null }>;
  try {
    const rows = await prisma.aiCallLog.groupBy({
      by: ["organizationId"],
      where: { startedAt: { gte: new Date(startedAt - ACTIVE_WINDOW_MS) } },
      _count: { _all: true },
    });
    grouped = rows as unknown as typeof grouped;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/relation .* does not exist|table .* does not exist/i.test(msg)) {
      return { periods: periods.map((p) => p.key), activeWorkspaces: 0, rolledUp: 0, errored: 0, deferred: 0, migrationPending: true };
    }
    throw err;
  }
  const orgs = grouped
    .map((r) => r.organizationId)
    .filter((v): v is string => typeof v === "string" && v.length > 0);

  const result: AiCostRollupResult = {
    periods: periods.map((p) => p.key),
    activeWorkspaces: orgs.length,
    rolledUp: 0,
    errored: 0,
    deferred: 0,
  };
  const jobs = orgs.flatMap((orgId) => periods.map((period) => ({ orgId, period })));
  for (let i = 0; i < jobs.length; i++) {
    if (clock() - startedAt > budgetMs) {
      result.deferred = jobs.length - i;
      break;
    }
    const { orgId, period } = jobs[i];
    try {
      await rollupWorkspaceMonth(orgId, period, now);
      result.rolledUp += 1;
    } catch (err) {
      console.warn("[ai-cost-rollup]", orgId, period.key, "failed:", err instanceof Error ? err.message : err);
      result.errored += 1;
    }
  }
  return result;
}
