import { describe, expect, it } from "vitest";
import { decideRefund, missingDmcaElements, autoRefundCapCents, type RefundFacts } from "../policy";

const now = new Date("2026-12-01T12:00:00Z");
const base: RefundFacts = {
  requesterRole: "owner",
  purchase: { id: "p1", sku: "ai_credits_small", status: "paid", pricePaidCents: 4_900, refundedAmountCents: 0, createdAt: new Date("2026-11-20T00:00:00Z"), stripePaymentIntentId: "pi_1", parentPurchaseId: null },
  usedSincePurchase: false, now, capCents: 50_000,
};
const withPurchase = (p: Partial<NonNullable<RefundFacts["purchase"]>>) => ({ ...base, purchase: { ...base.purchase!, ...p } });

describe("decideRefund", () => {
  it("auto-refunds a whole, unused, recent pack for an owner", () => {
    expect(decideRefund(base)).toEqual({ kind: "auto_refund", purchaseId: "p1", amountCents: 4_900, paymentIntentId: "pi_1" });
    expect(decideRefund({ ...base, requesterRole: "admin" }).kind).toBe("auto_refund");
  });
  it("never refunds for a non-admin", () => {
    expect(decideRefund({ ...base, requesterRole: "operator" })).toEqual({ kind: "not_allowed", reason: "requester_not_owner_or_admin" });
  });
  it.each([
    ["outside the window", withPurchase({ createdAt: new Date("2026-10-01T00:00:00Z") }), "outside_refund_window", "decline"],
    ["above the cap", withPurchase({ pricePaidCents: 60_000 }), "above_auto_refund_cap", "approve"],
    ["already refunded", withPurchase({ refundedAmountCents: 100, status: "partially_refunded" }), "already_refunded", "review"],
    ["bonus credit", withPurchase({ parentPurchaseId: "p0", sku: "ai_credits_bonus" }), "not_a_refundable_purchase", "decline"],
    ["promotional credit", withPurchase({ sku: "switch_credit" }), "not_a_refundable_purchase", "decline"],
    ["no payment record", withPurchase({ stripePaymentIntentId: null }), "payment_record_missing", "review"],
    ["partly used", { ...base, usedSincePurchase: true }, "credit_partly_used", "approve"],
  ])("escalates when %s", (_w, facts, reason, recommendation) => {
    expect(decideRefund(facts as RefundFacts)).toEqual({ kind: "escalate", reason, recommendation });
  });
  it("bounds the configured cap", () => {
    expect(autoRefundCapCents({ SUPPORT_AUTO_REFUND_MAX_CENTS: "2500" })).toBe(2_500);
    expect(autoRefundCapCents({ SUPPORT_AUTO_REFUND_MAX_CENTS: "99999999" })).toBe(50_000);
  });
});

describe("DMCA notice completeness", () => {
  it("lists every missing element of a bare notice", () => {
    expect(missingDmcaElements("You copied my stuff").length).toBe(6);
  });
  it("accepts a complete notice", () => {
    const notice = "My copyrighted work is the photo. Infringing material: https://x.example/a. Phone +1 555 123 4567. I have a good faith belief this use is not authorized. Under penalty of perjury, this notice is accurate. /s/ Jane Doe";
    expect(missingDmcaElements(notice)).toEqual([]);
  });
});
