/**
 * V19 Support money and escalation policy. Pure; no I/O.
 *
 * Refunds follow the published Terms: unused prepaid AI credit is refundable on
 * request within 30 days of purchase. V19 Support refunds automatically only the
 * clearly-in-policy case it can prove from records: a whole paid credit pack,
 * nothing used since it was bought, bought within 30 days, not refunded before,
 * at most the auto-refund cap, requested by an owner or admin of that workspace.
 * Everything else is a money decision outside the automatic policy and goes to
 * the founder with a recommendation. Bonus and promotional credit is never cash.
 */

export const REFUND_WINDOW_DAYS = 30;
export const DEFAULT_AUTO_REFUND_MAX_CENTS = 50_000;
const REFUNDABLE_SKUS = new Set(["ai_credits_small", "ai_credits_medium", "ai_credits_large", "commitment_5000", "commitment_25000", "commitment_100000"]);

export interface RefundFacts {
  requesterRole: string | null;
  purchase: {
    id: string;
    sku: string;
    status: string;
    pricePaidCents: number;
    refundedAmountCents: number;
    createdAt: Date;
    stripePaymentIntentId: string | null;
    parentPurchaseId: string | null;
  } | null;
  /** Any AI usage reservation for the workspace since the purchase. Conservative: any use means "not wholly unused". */
  usedSincePurchase: boolean;
  now: Date;
  capCents: number;
}

export type RefundDecision =
  | { kind: "auto_refund"; purchaseId: string; amountCents: number; paymentIntentId: string }
  | { kind: "not_allowed"; reason: "requester_not_owner_or_admin" | "no_purchase_found" }
  | { kind: "escalate"; reason: RefundEscalationReason; recommendation: "approve" | "decline" | "review" };

export type RefundEscalationReason =
  | "outside_refund_window"
  | "credit_partly_used"
  | "above_auto_refund_cap"
  | "already_refunded"
  | "not_a_refundable_purchase"
  | "payment_record_missing";

export function decideRefund(f: RefundFacts): RefundDecision {
  if (f.requesterRole !== "owner" && f.requesterRole !== "admin") return { kind: "not_allowed", reason: "requester_not_owner_or_admin" };
  const p = f.purchase;
  if (!p) return { kind: "not_allowed", reason: "no_purchase_found" };
  if (p.parentPurchaseId || !REFUNDABLE_SKUS.has(p.sku)) return { kind: "escalate", reason: "not_a_refundable_purchase", recommendation: "decline" };
  if (p.refundedAmountCents > 0 || p.status !== "paid") return { kind: "escalate", reason: "already_refunded", recommendation: "review" };
  if (!p.stripePaymentIntentId) return { kind: "escalate", reason: "payment_record_missing", recommendation: "review" };
  const ageDays = (f.now.getTime() - p.createdAt.getTime()) / 86_400_000;
  if (ageDays > REFUND_WINDOW_DAYS) return { kind: "escalate", reason: "outside_refund_window", recommendation: "decline" };
  if (f.usedSincePurchase) return { kind: "escalate", reason: "credit_partly_used", recommendation: "approve" };
  if (!Number.isSafeInteger(p.pricePaidCents) || p.pricePaidCents <= 0) return { kind: "escalate", reason: "payment_record_missing", recommendation: "review" };
  if (p.pricePaidCents > f.capCents) return { kind: "escalate", reason: "above_auto_refund_cap", recommendation: "approve" };
  return { kind: "auto_refund", purchaseId: p.id, amountCents: p.pricePaidCents, paymentIntentId: p.stripePaymentIntentId };
}

export function autoRefundCapCents(env: Record<string, string | undefined> = process.env): number {
  const raw = Number(env.SUPPORT_AUTO_REFUND_MAX_CENTS);
  return Number.isSafeInteger(raw) && raw >= 0 && raw <= 500_000 ? raw : DEFAULT_AUTO_REFUND_MAX_CENTS;
}

export const autoRefundsEnabled = (env: Record<string, string | undefined> = process.env) => env.SUPPORT_AUTO_REFUNDS !== "off";

// ---------------------------------------------------------------------------
// Escalation to the founder
// ---------------------------------------------------------------------------

export type EscalationReason =
  | "legal"
  | "dmca_notice"
  | "privacy_request"
  | "account_security"
  | "security_report"
  | "abuse_report"
  | "refund_outside_policy"
  | "human_requested_twice"
  | "unresolved_after_followups"
<<<<<<< HEAD
  | "support_failed"
  | "customer_unsatisfied";
=======
  | "support_failed";
>>>>>>> 08a166208d96fede73d85230e5246a346239b70c

export const ESCALATION_LABEL: Record<EscalationReason, string> = {
  legal: "Legal matter",
  dmca_notice: "Copyright (DMCA) notice",
  privacy_request: "Privacy or deletion request",
  account_security: "Account security (identity check needed)",
  security_report: "Security vulnerability report",
  abuse_report: "Abuse report",
  refund_outside_policy: "Refund outside the automatic policy",
  human_requested_twice: "Customer asked twice for a person",
  unresolved_after_followups: "Not resolved after two follow-ups",
  support_failed: "V19 Support could not answer (failed after retries)",
<<<<<<< HEAD
  customer_unsatisfied: "Customer said the answer did not solve it, twice",
=======
>>>>>>> 08a166208d96fede73d85230e5246a346239b70c
};

/** Elements a DMCA notice must contain (17 U.S.C. §512(c)(3)(A)). */
export const DMCA_ELEMENTS = [
  { id: "signature", label: "a physical or electronic signature of the copyright owner or someone authorized to act for them", test: /(\/s\/|\b(signed|signature|sincerely)\b)/i },
  { id: "work", label: "identification of the copyrighted work you say is infringed", test: /\b(copyrighted work|my work|our work|original work|work (is|titled))\b/i },
  { id: "material", label: "identification of the material you say is infringing, with enough detail (such as a URL) to locate it", test: /https?:\/\/\S+/i },
  { id: "contact", label: "your contact information (address, phone number and email)", test: /\b(phone|tel|address|\+?\d[\d ()-]{7,})\b/i },
  { id: "good_faith", label: "a statement that you have a good-faith belief the use is not authorized by the copyright owner, its agent or the law", test: /\bgood[- ]faith\b/i },
  { id: "accuracy", label: "a statement, under penalty of perjury, that the notice is accurate and that you are authorized to act for the copyright owner", test: /\bpenalty of perjury\b/i },
] as const;

export function missingDmcaElements(text: string): string[] {
  return DMCA_ELEMENTS.filter((e) => !e.test.test(text)).map((e) => e.label);
}
