/**
 * Prepaid (permanent) AI credits are spent only by usage beyond a month's plan allowance.
 * Before this, the legacy allowance compared this month's usage with the plan allowance plus
 * every permanent credit ever bought, so purchased credits came back each month.
 *
 * Because admission hard-stops at the pool, any usage above a past month's plan allowance (and
 * that month's month-only credits) can only have been paid from permanent credits. Summing that
 * overflow over past months gives what was spent, capped at what was bought. The current plan
 * allowance stands in for past months' allowance; if a past plan was larger this undercounts the
 * spend, never overcounts it.
 */
import { Prisma } from "@/lib/prismaClient";

type Purchase = { validFor: string; periodMonth: string; status: string; deliveredAICreditsCents: number; reversedAICreditsCents: number; appliedAt: Date | null; createdAt: Date };
type MonthlyUsage = { month: string; billedCents: number };

const netCents = (p: Purchase) => Math.max(0, p.deliveredAICreditsCents - p.reversedAICreditsCents);

/** Pure: permanent credits already spent before `currentMonth` (YYYY-MM). */
export function spentPermanentCredits(input: { baseCents: number; currentMonth: string; permanent: readonly Purchase[]; monthOnly: readonly Purchase[]; usage: readonly MonthlyUsage[] }): number {
  const bought = input.permanent.reduce((s, p) => s + netCents(p), 0);
  if (bought <= 0) return 0;
  const monthOnlyBy = new Map<string, number>();
  for (const p of input.monthOnly) monthOnlyBy.set(p.periodMonth, (monthOnlyBy.get(p.periodMonth) ?? 0) + netCents(p));
  let spent = 0;
  for (const u of input.usage) {
    if (u.month >= input.currentMonth || !Number.isSafeInteger(u.billedCents) || u.billedCents <= 0) continue;
    spent += Math.max(0, u.billedCents - input.baseCents - (monthOnlyBy.get(u.month) ?? 0));
  }
  return Math.min(spent, bought);
}

type Tx = {
  $queryRaw: <T>(query: Prisma.Sql) => Promise<T>;
  addOnPurchase: { findMany: (args: { where: Record<string, unknown> }) => Promise<Purchase[]> };
};

/** Reads past months' usage and month-only credits for the permanent purchases given. */
export async function readSpentPermanentCredits(tx: Tx, organizationId: string, now: Date, baseCents: number, permanent: readonly Purchase[]): Promise<number> {
  const live = permanent.filter((p) => p.validFor === "permanent" && netCents(p) > 0);
  if (live.length === 0) return 0;
  const first = live.reduce((m, p) => { const at = p.appliedAt ?? p.createdAt; return at < m ? at : m; }, live[0].appliedAt ?? live[0].createdAt);
  const since = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1));
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  if (since >= monthStart) return 0;
  const [rows, monthOnly] = await Promise.all([
    tx.$queryRaw<Array<{ month: string; billed: bigint | number | null }>>(Prisma.sql`
      SELECT to_char(date_trunc('month', "createdAt"), 'YYYY-MM') AS month, SUM("billedCents") AS billed
      FROM "UsageEvent"
      WHERE "organizationId" = ${organizationId} AND "eventKind" = 'ai_invocation' AND "createdAt" >= ${since} AND "createdAt" < ${monthStart}
      GROUP BY 1`),
    tx.addOnPurchase.findMany({ where: { organizationId, status: { in: ["paid", "partially_refunded"] }, validFor: "current_month", periodMonth: { gte: since.toISOString().slice(0, 7), lt: monthStart.toISOString().slice(0, 7) } } }),
  ]);
  const usage = rows.map((r) => ({ month: r.month, billedCents: Number(r.billed ?? 0) }));
  if (usage.some((u) => !Number.isSafeInteger(u.billedCents) || u.billedCents < 0)) throw new Error("prepaid_usage_invalid");
  return spentPermanentCredits({ baseCents, currentMonth: monthStart.toISOString().slice(0, 7), permanent: live, monthOnly, usage });
}
