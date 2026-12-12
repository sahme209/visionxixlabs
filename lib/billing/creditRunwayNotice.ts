/**
 * The email that tells owners and admins, before AI work stops, that the prepaid AI credit is
 * about to run out. Pure; no I/O.
 *
 * Two notices a month at most, each sent once (keyed by kind and month):
 *   - credit_runs_out_soon: at this month's pace the credit runs out within 5 days, before the month ends.
 *   - credit_used_up: the credit is used up, so the Agent stops before each paid step.
 * Both say the date in the customer's terms, the pack that covers the rest of the month with its
 * price, and the free way beside it (their own AI key). Nothing is bought by the email.
 */
import { suggestCreditPack, type CreditPackLike } from "./creditSuggestion";
import { moneyText } from "./requestReceipt";

export type CreditRunwayKind = "credit_runs_out_soon" | "credit_used_up";
export const CREDIT_RUNWAY_ACTION = "credit_runway_notice_sent";
export const CREDIT_RUNWAY_SOON_DAYS = 5;

export interface CreditRunwayFacts {
  usedCents: number;
  leftCents: number;
  packs: readonly CreditPackLike[];
  now: Date;
}
export interface PlannedRunwayNotice { kind: CreditRunwayKind; key: string; subject: string; body: string }

const DAY = 86_400_000;
const SITE = "https://visionxixlabs.com";
const CREDIT_URL = `${SITE}/control/usage-billing?tab=credits`;
const KEY_URL = `${SITE}/control/ai-agents#provider-keys-heading`;
const monthKey = (d: Date) => d.toISOString().slice(0, 7);
const dayMonth = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** When the credit runs out at this month's pace, or null when the pace can't tell. */
export function creditRunsOutAt(usedCents: number, leftCents: number, now: Date): Date | null {
  if (usedCents <= 0) return null;
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const perDay = usedCents / Math.max(1, (now.getTime() - start) / DAY);
  if (leftCents <= 0) return now;
  return new Date(now.getTime() + (leftCents / perDay) * DAY);
}

export function planCreditRunwayNotice(f: CreditRunwayFacts, sentKeys: ReadonlySet<string>): PlannedRunwayNotice | null {
  if (!Number.isFinite(f.now.getTime()) || f.usedCents <= 0) return null;
  const month = monthKey(f.now);
  const usedUp = f.leftCents <= 0;
  const kind: CreditRunwayKind = usedUp ? "credit_used_up" : "credit_runs_out_soon";
  const key = `${kind}:${month}`;
  if (sentKeys.has(key) || (!usedUp && sentKeys.has(`credit_used_up:${month}`))) return null;
  const at = creditRunsOutAt(f.usedCents, f.leftCents, f.now);
  if (!at) return null;
  const monthEnd = Date.UTC(f.now.getUTCFullYear(), f.now.getUTCMonth() + 1, 1);
  if (!usedUp && (at.getTime() >= monthEnd || at.getTime() - f.now.getTime() > CREDIT_RUNWAY_SOON_DAYS * DAY)) return null;

  const suggestion = suggestCreditPack({ usedCents: f.usedCents, leftCents: Math.max(0, f.leftCents), now: f.now, packs: f.packs });
  const pack = suggestion ? f.packs.find((p) => p.sku === suggestion.sku) : undefined;
  const offer = pack
    ? `${moneyText(pack.creditCents + pack.bonusCents)} of credit for ${moneyText(pack.priceCents)} covers ${pack.creditCents + pack.bonusCents >= (suggestion?.shortfallCents ?? 0) ? "the rest of the month at this pace" : "part of the rest of the month"}. Prepaid credit never expires and nothing renews on its own.`
    : "You can add credit in any amount from $10. Prepaid credit never expires and nothing renews on its own.";
  const opening = usedUp
    ? "Your workspace's AI credit for this month is used up, so the V19 Agent now stops before each paid step and waits. Nothing was charged for the steps it didn't take, and deployments, approvals and everything else keep working."
    : `At this month's pace, your workspace's AI credit runs out around ${dayMonth(at)}. When it does, the V19 Agent stops before each paid step and waits; deployments, approvals and everything else keep working.`;
  return {
    kind, key,
    subject: usedUp ? "Your V19 AI credit is used up" : `Your V19 AI credit runs out around ${dayMonth(at)}`,
    body: [
      opening,
      `${offer} Add credit: ${CREDIT_URL}`,
      `Or use your own AI provider key instead: the first $50 of own-key usage each month has no V19 fee. ${KEY_URL}`,
      "You're getting this because you're an owner, admin or finance viewer of the workspace. We send it at most once for each of these two moments a month.",
    ].join("\n\n"),
  };
}

export function parseSentRunwayKey(metadata: unknown): { organizationId: string; key: string } | null {
  if (!metadata || typeof metadata !== "object") return null;
  const m = metadata as Record<string, unknown>;
  return typeof m.organizationId === "string" && typeof m.key === "string" ? { organizationId: m.organizationId, key: m.key } : null;
}
