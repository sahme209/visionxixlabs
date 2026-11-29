import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ eventCreate: vi.fn(), find: vi.fn(), update: vi.fn(), updateMany: vi.fn(), upsert: vi.fn() }));
vi.mock("@/lib/db", () => ({
  prisma: {
    $transaction: async (callback: (tx: unknown) => unknown) => callback({
      stripeBillingEvent: { create: m.eventCreate },
      addOnPurchase: { findUnique: m.find, update: m.update, updateMany: m.updateMany, upsert: m.upsert },
    }),
  },
}));
import { fulfillAICreditCheckout, reverseAICreditRefund } from "../aiCreditFulfillment";

const pack = { id: "purchase-2", organizationId: "org-1", sku: "ai_credits_2000", pricePaidCents: 200_000, deliveredAICreditsCents: 200_000, stripeCheckoutSessionId: "cs_test_2", stripePaymentIntentId: null, status: "pending", appliedAt: null, refundedAmountCents: 0, reversedAICreditsCents: 0, purchasedBy: "u1", correlationId: "c1", validFor: "permanent", refundedAt: null };
const session = { id: "cs_test_2", payment_status: "paid", payment_intent: "pi_test_2", amount_total: 200_000, currency: "usd", metadata: { purpose: "axiom_ai_credit_add_on", addOnPurchaseId: "purchase-2", organizationId: "org-1", sku: "ai_credits_2000" } };

beforeEach(() => { vi.resetAllMocks(); m.eventCreate.mockResolvedValue({}); m.find.mockResolvedValue(pack); m.update.mockResolvedValue({ ...pack, status: "paid" }); m.upsert.mockResolvedValue({}); m.updateMany.mockResolvedValue({ count: 1 }); });

describe("bonus credit on larger packs", () => {
  it("grants one bonus row (+10% on $2,000) that expires 12 months after payment", async () => {
    await fulfillAICreditCheckout({ id: "evt_b1", type: "checkout.session.completed" }, session);
    const call = m.upsert.mock.calls[0][0];
    expect(call.where).toEqual({ parentPurchaseId: "purchase-2" });
    expect(call.update).toEqual({});
    expect(call.create).toMatchObject({ organizationId: "org-1", sku: "ai_credits_bonus", pricePaidCents: 0, deliveredAICreditsCents: 20_000, status: "paid", parentPurchaseId: "purchase-2" });
    const applied: Date = call.create.appliedAt, expires: Date = call.create.expiresAt;
    expect(expires.getUTCFullYear() - applied.getUTCFullYear()).toBe(1);
    expect(expires.getUTCMonth()).toBe(applied.getUTCMonth());
  });
  it("grants no bonus for small packs or a pack already refunded", async () => {
    m.find.mockResolvedValue({ ...pack, sku: "ai_credits_small", pricePaidCents: 1000, deliveredAICreditsCents: 1000 });
    await fulfillAICreditCheckout({ id: "evt_b2", type: "checkout.session.completed" }, { ...session, amount_total: 1000, metadata: { ...session.metadata, sku: "ai_credits_small" } });
    m.find.mockResolvedValue({ ...pack, refundedAmountCents: 5000 });
    await fulfillAICreditCheckout({ id: "evt_b3", type: "checkout.session.completed" }, session);
    expect(m.upsert).not.toHaveBeenCalled();
  });
  it("revokes the bonus when its pack is refunded", async () => {
    m.find.mockResolvedValue({ ...pack, status: "paid", stripePaymentIntentId: "pi_test_2", appliedAt: new Date() });
    await reverseAICreditRefund({ id: "evt_r1", type: "charge.refunded" }, { payment_intent: "pi_test_2", amount_refunded: 50_000, currency: "usd", metadata: session.metadata });
    expect(m.updateMany).toHaveBeenCalledWith({ where: { parentPurchaseId: "purchase-2", organizationId: "org-1", refundedAt: null }, data: expect.objectContaining({ status: "refunded" }) });
  });
});
