/**
 * Which credit pack to point at first when someone opens "Add credit". Pure.
 *
 * It reads this month's own pace: what was used so far, per elapsed day, carried to the end of the
 * UTC month. If the balance left does not cover that, the suggestion is the smallest pack that
 * does; if no pack is that large, the largest. When the balance already lasts, or nothing was used
 * yet, there is no suggestion and the smallest pack is simply first. It never invents a number:
 * the reason text says exactly what the suggestion is based on.
 */
export interface CreditPackLike { sku: string; priceCents: number; creditCents: number; bonusCents: number }

export interface CreditSuggestion {
  sku: string;
  /** Cents the month still needs beyond the balance, at this month's pace. */
  shortfallCents: number;
  reason: string;
}

const DAY = 86_400_000;

export function suggestCreditPack(input: { usedCents: number; leftCents: number; now: Date; packs: readonly CreditPackLike[] }): CreditSuggestion | null {
  const { usedCents, leftCents, now, packs } = input;
  if (!packs.length || usedCents <= 0) return null;
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const elapsedDays = Math.max(1, (now.getTime() - start) / DAY);
  const remainingDays = Math.max(0, (end - now.getTime()) / DAY);
  const needCents = Math.ceil((usedCents / elapsedDays) * remainingDays);
  const shortfallCents = needCents - leftCents;
  if (shortfallCents <= 0) return null;
  const sorted = [...packs].sort((a, b) => a.creditCents + a.bonusCents - (b.creditCents + b.bonusCents));
  const pick = sorted.find((pack) => pack.creditCents + pack.bonusCents >= shortfallCents) ?? sorted[sorted.length - 1];
  const covers = pick.creditCents + pick.bonusCents >= shortfallCents;
  return {
    sku: pick.sku, shortfallCents,
    reason: covers ? "Covers the rest of this month at this month's pace." : "The largest pack; this month's pace needs more than one.",
  };
}
