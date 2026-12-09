/**
 * Revenue at risk (pure): how much of the last 12 months' revenue came from paying workspaces that
 * show a sign of leaving. Each workspace counts once, under its strongest sign: a failed payment,
 * a plan set to cancel, gone quiet, use falling, then a feature it stopped using. The figure is what those accounts paid, not a
 * forecast of what will be lost: some will stay, and the page says so.
 */
import { CANCEL_REASON } from "./operations";
import { fallingUse, isGoneQuiet, stoppedAFeature, type CustomerFilter, type CustomerRow } from "./customerList";

export type RiskSign = "payment_failed" | "cancelling" | "gone_quiet" | "usage_falling" | "feature_stopped";
export const RISK_ORDER: readonly RiskSign[] = ["payment_failed", "cancelling", "gone_quiet", "usage_falling", "feature_stopped"];
export const RISK_TEXT: Record<RiskSign, string> = {
  payment_failed: "Card payment failed",
  cancelling: "Set to cancel",
  gone_quiet: "Paying, gone quiet",
  usage_falling: "Paying, use falling",
  feature_stopped: "Paying, stopped a feature",
};
/** Where the customer list shows each group. */
export const RISK_FILTER: Record<RiskSign, CustomerFilter> = { payment_failed: "at_risk", cancelling: "at_risk", gone_quiet: "gone_quiet", usage_falling: "usage_falling", feature_stopped: "feature_stopped" };

export interface RiskGroup { sign: RiskSign; workspaces: number; paid12mCents: number }
export interface RiskAccount { organizationId: string; sign: RiskSign; paid12mCents: number }
export interface RevenueAtRisk {
  /** Revenue from every paying workspace over 12 months. */
  payingCents: number;
  atRiskCents: number;
  /** Whole percent of paying revenue at risk; null when nothing was paid. */
  sharePct: number | null;
  groups: RiskGroup[];
  /** The accounts worth the most, at most `top`. */
  largest: RiskAccount[];
  headline: string;
  /** False when feature use could not be read, so "stopped a feature" was not checked. */
  featuresRead: boolean;
}

export function riskSign(r: CustomerRow, now: Date): RiskSign | null {
  if (!r.paying) return null;
  if (r.planStatus === "past_due") return "payment_failed";
  if (r.reasons.includes(CANCEL_REASON)) return "cancelling";
  if (isGoneQuiet(r, now)) return "gone_quiet";
  if (fallingUse(r, now)) return "usage_falling";
  if (stoppedAFeature(r, now)) return "feature_stopped";
  return null;
}

const usd = (cents: number) => `$${Math.round(cents / 100).toLocaleString("en-US")}`;

/** `featuresRead` says whether the rows carry feature use; without it the result says that sign was not checked. */
export function revenueAtRisk(rows: readonly CustomerRow[], now: Date, top = 5, featuresRead = false): RevenueAtRisk {
  const paid = (r: CustomerRow) => Math.max(0, Number.isFinite(r.paid12mCents) ? r.paid12mCents : 0);
  const paying = rows.filter((r) => r.paying);
  const payingCents = paying.reduce((t, r) => t + paid(r), 0);
  const flagged = paying.flatMap((r) => { const sign = riskSign(r, now); return sign ? [{ organizationId: r.organizationId, sign, paid12mCents: paid(r) }] : []; });
  const groups = RISK_ORDER.map((sign) => {
    const g = flagged.filter((f) => f.sign === sign);
    return { sign, workspaces: g.length, paid12mCents: g.reduce((t, f) => t + f.paid12mCents, 0) };
  }).filter((g) => g.workspaces > 0);
  const atRiskCents = groups.reduce((t, g) => t + g.paid12mCents, 0);
  const sharePct = payingCents > 0 ? Math.round((atRiskCents / payingCents) * 100) : null;
  const largest = [...flagged].sort((a, b) => b.paid12mCents - a.paid12mCents || a.organizationId.localeCompare(b.organizationId)).slice(0, top);
  const n = flagged.length;
  const headline =
    paying.length === 0 ? "No paying workspace yet, so no revenue is at risk."
    : n === 0 ? "No paying workspace shows a sign of leaving right now."
    : `${n} paying workspace${n === 1 ? "" : "s"} show${n === 1 ? "s" : ""} a sign of leaving. Together they paid ${usd(atRiskCents)} in the last 12 months${sharePct === null ? "" : `, ${sharePct}% of paying revenue`}.`;
  return { payingCents, atRiskCents, sharePct, groups, largest, headline, featuresRead };
}
