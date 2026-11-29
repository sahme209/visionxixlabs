/**
 * Prepaid (permanent) AI credits are spent only by usage beyond a month's plan allowance.
 * Before this, the legacy allowance compared this month's usage with the plan allowance plus
 * every permanent credit ever bought, so purchased credits came back each month.
 *
 * Because admission hard-stops at the pool, any usage above a past month's plan allowance (and
 * that month's month-only credits) can only have been paid from prepaid credits. That overflow is
 * drawn month by month from the credits active that month: bonus credits first (soonest expiry
 * first), then paid credits (oldest first). Bonus credit left when it expires is gone; paid credit
 * never expires. The current plan allowance stands in for past months' allowance; if a past plan
 * was larger this undercounts the spend, never overcounts it.
 */
import { Prisma } from "@/lib/prismaClient";

type Purchase = { validFor: string; periodMonth: string; status: string; deliveredAICreditsCents: number; reversedAICreditsCents: number; appliedAt: Date | null; createdAt: Date; expiresAt?: Date | null };
type MonthlyUsage = { month: string; billedCents: number };

const netCents = (p: Purchase) => Math.max(0, p.deliveredAICreditsCents - p.reversedAICreditsCents);
const monthKey = (d: Date) => d.toISOString().slice(0, 7);
const monthStartOf = (month: string) => new Date(`${month}-01T00:00:00Z`);
const nextMonth = (month: string) => { const d = monthStartOf(month); d.setUTCMonth(d.getUTCMonth() + 1); return monthKey(d); };

/**
 * Pure: prepaid credit that is no longer available at `now` (spent in earlier months, or bonus
 * credit that expired unspent), out of the permanent rows given.
 */
export function unavailablePrepaidCredits(input: { baseCents: number; currentMonth: string; now: Date; permanent: readonly Purchase[]; monthOnly: readonly Purchase[]; usage: readonly MonthlyUsage[] }): number {
  const sources = input.permanent.filter((p) => netCents(p) > 0).map((p) => ({ remaining: netCents(p), applied: p.appliedAt ?? p.createdAt, expiresAt: p.expiresAt ?? null }));
  const total = sources.reduce((s, x) => s + x.remaining, 0);
  if (total === 0) return 0;
  const monthOnlyBy = new Map<string, number>();
  for (const p of input.monthOnly) monthOnlyBy.set(p.periodMonth, (monthOnlyBy.get(p.periodMonth) ?? 0) + netCents(p));
  const usageBy = new Map(input.usage.filter((u) => Number.isSafeInteger(u.billedCents) && u.billedCents > 0).map((u) => [u.month, u.billedCents]));
  // Bonus (expiring) first by soonest expiry, then paid by oldest.
  sources.sort((a, b) => (a.expiresAt ? 0 : 1) - (b.expiresAt ? 0 : 1) || (a.expiresAt?.getTime() ?? 0) - (b.expiresAt?.getTime() ?? 0) || a.applied.getTime() - b.applied.getTime());
  const first = sources.reduce((m, s) => (s.applied < m ? s.applied : m), sources[0].applied);
  for (let month = monthKey(first); month < input.currentMonth; month = nextMonth(month)) {
    let overflow = Math.max(0, (usageBy.get(month) ?? 0) - input.baseCents - (monthOnlyBy.get(month) ?? 0));
    const start = monthStartOf(month), end = monthStartOf(nextMonth(month));
    for (const s of sources) {
      if (overflow === 0) break;
      if (s.applied >= end || (s.expiresAt && s.expiresAt <= start) || s.remaining === 0) continue;
      const take = Math.min(overflow, s.remaining);
      s.remaining -= take; overflow -= take;
    }
  }
  const available = sources.reduce((sum, s) => sum + (s.expiresAt && s.expiresAt <= input.now ? 0 : s.remaining), 0);
  return total - available;
}

/** Back-compatible pure wrapper: credit spent before `currentMonth` (no expiry considered). */
export function spentPermanentCredits(input: { baseCents: number; currentMonth: string; permanent: readonly Purchase[]; monthOnly: readonly Purchase[]; usage: readonly MonthlyUsage[] }): number {
  return unavailablePrepaidCredits({ ...input, now: monthStartOf(input.currentMonth), permanent: input.permanent.map((p) => ({ ...p, expiresAt: null })) });
}

type Tx = {
  $queryRaw: <T>(query: Prisma.Sql) => Promise<T>;
  addOnPurchase: { findMany: (args: { where: Record<string, unknown> }) => Promise<Purchase[]> };
};

/** Reads past months' usage and month-only credits; returns prepaid credit no longer available. */
export async function readSpentPermanentCredits(tx: Tx, organizationId: string, now: Date, baseCents: number, permanent: readonly Purchase[]): Promise<number> {
  const live = permanent.filter((p) => p.validFor === "permanent" && netCents(p) > 0);
  if (live.length === 0) return 0;
  const first = live.reduce((m, p) => { const at = p.appliedAt ?? p.createdAt; return at < m ? at : m; }, live[0].appliedAt ?? live[0].createdAt);
  const since = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1));
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const anyExpiring = live.some((p) => p.expiresAt);
  if (since >= monthStart && !anyExpiring) return 0;
  const [rows, monthOnly] = since >= monthStart ? [[], []] as const : await Promise.all([
    tx.$queryRaw<Array<{ month: string; billed: bigint | number | null }>>(Prisma.sql`
      SELECT to_char(date_trunc('month', "createdAt"), 'YYYY-MM') AS month, SUM("billedCents") AS billed
      FROM "UsageEvent"
      WHERE "organizationId" = ${organizationId} AND "eventKind" = 'ai_invocation' AND "createdAt" >= ${since} AND "createdAt" < ${monthStart}
      GROUP BY 1`),
    tx.addOnPurchase.findMany({ where: { organizationId, status: { in: ["paid", "partially_refunded"] }, validFor: "current_month", periodMonth: { gte: since.toISOString().slice(0, 7), lt: monthStart.toISOString().slice(0, 7) } } }),
  ]);
  const usage = rows.map((r) => ({ month: r.month, billedCents: Number(r.billed ?? 0) }));
  if (usage.some((u) => !Number.isSafeInteger(u.billedCents) || u.billedCents < 0)) throw new Error("prepaid_usage_invalid");
  return unavailablePrepaidCredits({ baseCents, currentMonth: monthStart.toISOString().slice(0, 7), now, permanent: live, monthOnly, usage });
}
