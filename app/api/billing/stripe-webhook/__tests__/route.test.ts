import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  creditCheckoutMode: vi.fn((): "test" | "live" | null => "test"),
  isStripeWebhookConfigured: vi.fn(),
  verifyWebhookSignature: vi.fn(),
  reconcileSubscriptionEvent: vi.fn(),
  fulfillCredit: vi.fn(),
  failCredit: vi.fn(),
  refundCredit: vi.fn(),
  refundAutomaticTopUp: vi.fn(),
  applyInvoice: vi.fn(),
}));
vi.mock("@/lib/billing/creditInvoice", () => ({ applyCreditInvoiceEvent: mocks.applyInvoice }));

vi.mock("@/lib/billing/stripeHelper", () => ({
  isStripeWebhookConfigured: mocks.isStripeWebhookConfigured,
  verifyWebhookSignature: mocks.verifyWebhookSignature,
  creditCheckoutMode: mocks.creditCheckoutMode,
}));
vi.mock("@/lib/billing/reconcileSubscriptionEvent", () => ({
  reconcileSubscriptionEvent: mocks.reconcileSubscriptionEvent,
}));
vi.mock("@/lib/billing/aiCreditFulfillment", () => ({
  fulfillAICreditCheckout: mocks.fulfillCredit,
  recordAICreditCheckoutFailure: mocks.failCredit,
  reverseAICreditRefund: mocks.refundCredit,
}));
vi.mock("@/lib/billing/automaticAICreditTopUpRefund", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/billing/automaticAICreditTopUpRefund")>(),
  recordAutomaticTopUpTestRefund: mocks.refundAutomaticTopUp,
}));

const originalBillingFlag = process.env.AXIOM_SELF_SERVICE_BILLING_ENABLED;

function request(event: object, signature = "signed") {
  return new NextRequest("https://visionxixlabs.com/api/billing/stripe-webhook", {
    method: "POST",
    headers: { "stripe-signature": signature },
    body: JSON.stringify(event),
  });
}

function subscriptionEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: "evt_1",
    livemode: false,
    type: "customer.subscription.updated",
    data: {
      object: {
        id: "sub_1",
        customer: "cus_1",
        status: "active",
        current_period_end: 1_800_000_000,
        cancel_at_period_end: false,
        items: { data: [{ quantity: 3 }] },
        metadata: { organizationId: "org-1", planId: "pro" },
      },
    },
    ...overrides,
  };
}

describe("POST /api/billing/stripe-webhook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AXIOM_SELF_SERVICE_BILLING_ENABLED = "true";
    mocks.isStripeWebhookConfigured.mockReturnValue(true);
    mocks.verifyWebhookSignature.mockReturnValue({ ok: true });
    mocks.reconcileSubscriptionEvent.mockResolvedValue("applied");
    mocks.fulfillCredit.mockResolvedValue({});
    mocks.failCredit.mockResolvedValue({});
    mocks.refundCredit.mockResolvedValue({});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    if (originalBillingFlag === undefined) delete process.env.AXIOM_SELF_SERVICE_BILLING_ENABLED;
    else process.env.AXIOM_SELF_SERVICE_BILLING_ENABLED = originalBillingFlag;
  });

  it("stays unavailable until billing is explicitly enabled", async () => {
    delete process.env.AXIOM_SELF_SERVICE_BILLING_ENABLED;
    const { POST } = await import("../route");
    const response = await POST(request(subscriptionEvent()));
    expect(response.status).toBe(503);
    expect(mocks.verifyWebhookSignature).not.toHaveBeenCalled();
  });

  it("rejects an invalid Stripe signature", async () => {
    mocks.verifyWebhookSignature.mockReturnValue({ ok: false, reason: "Invalid signature." });
    const { POST } = await import("../route");
    const response = await POST(request(subscriptionEvent()));
    expect(response.status).toBe(401);
    expect(mocks.reconcileSubscriptionEvent).not.toHaveBeenCalled();
  });

  it("does not grant entitlements from checkout completion", async () => {
    const event = subscriptionEvent({ type: "checkout.session.completed" });
    const { POST } = await import("../route");
    const response = await POST(request(event));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ignored: "awaiting_subscription_event" });
    expect(mocks.reconcileSubscriptionEvent).not.toHaveBeenCalled();
  });

  it("fulfills a signed paid AI-credit checkout", async () => {
    const event = {
      id: "evt_credit_1",
      livemode: false,
      type: "checkout.session.completed",
      data: { object: { id: "cs_test_1", payment_status: "paid", amount_total: 1000, currency: "usd", payment_intent: "pi_test_1", metadata: { purpose: "axiom_ai_credit_add_on", organizationId: "org-1", addOnPurchaseId: "purchase-1", sku: "ai_credits_small" } } },
    };
    const { POST } = await import("../route");
    expect((await POST(request(event))).status).toBe(200);
    expect(mocks.fulfillCredit).toHaveBeenCalledWith({ id: "evt_credit_1", type: "checkout.session.completed" }, event.data.object);
    expect(mocks.reconcileSubscriptionEvent).not.toHaveBeenCalled();
  });

  it("accepts live credit events only after the owner opens live credit sales", async () => {
    const live = {
      id: "evt_credit_live",
      livemode: true,
      type: "checkout.session.completed",
      data: { object: { id: "cs_live_1", payment_status: "paid", amount_total: 1000, currency: "usd", payment_intent: "pi_live_1", metadata: { purpose: "axiom_ai_credit_add_on", organizationId: "org-1", addOnPurchaseId: "purchase-1", sku: "ai_credits_small" } } },
    };
    const { POST } = await import("../route");
    mocks.creditCheckoutMode.mockReturnValue("test");
    expect((await POST(request(live))).status).toBe(400);
    expect(mocks.fulfillCredit).not.toHaveBeenCalled();
    mocks.creditCheckoutMode.mockReturnValue("live");
    expect((await POST(request(live))).status).toBe(200);
    expect(mocks.fulfillCredit).toHaveBeenCalledWith({ id: "evt_credit_live", type: "checkout.session.completed" }, live.data.object);
    expect((await POST(request({ ...live, id: "evt_credit_test_in_live", livemode: false }))).status).toBe(400);
    mocks.creditCheckoutMode.mockReturnValue("test");
  });

  it.each([["StripeBillingEvent", 200], ["AddOnPurchase", 500]] as const)(
    "distinguishes a duplicate ledger entry from a purchase binding conflict (%s)",
    async (modelName, status) => {
      mocks.refundCredit.mockRejectedValueOnce({code:"P2002",meta:{modelName}});
      const { POST } = await import("../route");
      const response = await POST(request({
        id:"evt_refund",type:"charge.refunded",data:{object:{payment_intent:"pi_test",amount_refunded:250,currency:"usd"}},
      }));
      expect(response.status).toBe(status);
      if (status === 200) expect(await response.json()).toMatchObject({replay:true});
      else expect(await response.json()).toMatchObject({ok:false,error:{code:"billing.write_failed"}});
    },
  );

  it("routes cumulative refunds through the credit reversal ledger", async () => {
    const event = { id: "evt_refund_1", type: "charge.refunded", data: { object: { payment_intent: "pi_test_1", amount_refunded: 500, currency: "usd" } } };
    const { POST } = await import("../route");
    expect((await POST(request(event))).status).toBe(200);
    expect(mocks.refundCredit).toHaveBeenCalledWith({ id: "evt_refund_1", type: "charge.refunded" }, event.data.object);
  });

  it("scopes automatic refund evidence to the signed test account and requests retry while payment is unbound", async () => {
    vi.stubEnv("AXIOM_PUBLIC_BILLING_POLICY", "axiom_public_anniversary_v1");
    vi.stubEnv("AXIOM_STRIPE_ACCOUNT_ID", "acct_fixture");
    vi.stubEnv("AXIOM_STRIPE_MODE", "test");
    vi.stubEnv("AXIOM_STRIPE_WEBHOOK_API_VERSION", "2024-06-20");
    const obj = { id: "ch_fixture", metadata: { purpose: "axiom_auto_ai_credit_top_up_v1" } };
    const event = { id: "evt_fixture", type: "charge.refunded", livemode: false, account: "acct_fixture",
      api_version: "2024-06-20", data: { object: obj } };
    const { POST } = await import("../route");
    mocks.verifyWebhookSignature.mockReturnValueOnce({ ok: false, reason: "Invalid signature." });
    expect((await POST(request(event))).status).toBe(401);
    expect((await POST(request({ ...event, livemode: true }))).status).toBe(400);
    expect((await POST(request({ ...event, account: "acct_other" }))).status).toBe(400);
    expect(mocks.refundAutomaticTopUp).not.toHaveBeenCalled();
    mocks.refundAutomaticTopUp.mockResolvedValueOnce("payment_unbound").mockResolvedValueOnce("replay");
    expect((await POST(request(event))).status).toBe(503);
    expect(await (await POST(request(event))).json()).toEqual({ ok: true, outcome: "replay" });
    expect(mocks.refundAutomaticTopUp).toHaveBeenCalledWith(expect.anything(), { accountId: "acct_fixture", livemode: false }, "evt_fixture", obj);
    expect(mocks.refundCredit).not.toHaveBeenCalled();
  });

  it("fails closed when a subscription event lacks authoritative identifiers", async () => {
    const event = subscriptionEvent({ id: undefined });
    const { POST } = await import("../route");
    const response = await POST(request(event));
    expect(response.status).toBe(400);
    expect(mocks.reconcileSubscriptionEvent).not.toHaveBeenCalled();
  });

  it("accepts an already applied event without mutating the plan", async () => {
    mocks.reconcileSubscriptionEvent.mockResolvedValueOnce("replay");
    const { POST } = await import("../route");
    const response = await POST(request(subscriptionEvent()));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ replay: true });
    expect(mocks.reconcileSubscriptionEvent).toHaveBeenCalledTimes(1);
  });

  it("rejects customer or subscription ownership conflicts", async () => {
    mocks.reconcileSubscriptionEvent.mockResolvedValueOnce("ownership_conflict");
    const { POST } = await import("../route");
    const response = await POST(request(subscriptionEvent()));
    expect(response.status).toBe(409);
    expect(mocks.reconcileSubscriptionEvent).toHaveBeenCalledTimes(1);
  });

  it("does not mutate entitlements when verification storage is unavailable", async () => {
    mocks.reconcileSubscriptionEvent.mockRejectedValueOnce(new Error("database unavailable"));
    const { POST } = await import("../route");
    const response = await POST(request(subscriptionEvent()));
    expect(response.status).toBe(503);
    expect(mocks.reconcileSubscriptionEvent).toHaveBeenCalledTimes(1);
  });

  it("forwards signed subscription identity to authoritative reconciliation", async () => {
    const { POST } = await import("../route");
    const response = await POST(request(subscriptionEvent()));
    expect(response.status).toBe(200);
    expect(mocks.reconcileSubscriptionEvent).toHaveBeenCalledWith({
      id: "evt_1", type: "customer.subscription.updated", organizationId: "org-1",
      customerId: "cus_1", subscriptionId: "sub_1", livemode: false,
    });
  });


  it("rejects a subscription event without explicit provider mode", async () => {
    const event = subscriptionEvent({ livemode: undefined });
    const { POST } = await import("../route");
    expect((await POST(request(event))).status).toBe(400);
    expect(mocks.reconcileSubscriptionEvent).not.toHaveBeenCalled();
  });

  it("does not silently replace an established workspace subscription", async () => {
    mocks.reconcileSubscriptionEvent.mockResolvedValueOnce("replacement_required");
    const { POST } = await import("../route");
    expect((await POST(request(subscriptionEvent()))).status).toBe(409);
  });

  describe("pay-by-invoice events", () => {
    const invoiceEvent = (overrides: Record<string, unknown> = {}) => ({
      id: "evt_inv", livemode: false, type: "invoice.paid",
      data: { object: { id: "in_1", metadata: { purpose: "axiom_credit_invoice", organizationId: "org-1", addOnPurchaseId: "p1" } } },
      ...overrides,
    });
    it("applies a signed invoice event from the open credit mode", async () => {
      mocks.applyInvoice.mockResolvedValue("applied");
      const { POST } = await import("../route");
      const res = await POST(request(invoiceEvent()));
      expect(res.status).toBe(200);
      expect(mocks.applyInvoice).toHaveBeenCalledWith(expect.objectContaining({ type: "invoice.paid", livemode: false }), expect.objectContaining({ id: "in_1" }));
      expect(mocks.reconcileSubscriptionEvent).not.toHaveBeenCalled();
    });
    it("refuses an invoice event from the other Stripe mode", async () => {
      const { POST } = await import("../route");
      expect((await POST(request(invoiceEvent({ livemode: true })))).status).toBe(400);
      expect(mocks.applyInvoice).not.toHaveBeenCalled();
    });
    it("rejects an event that does not match a stored invoice", async () => {
      mocks.applyInvoice.mockResolvedValue("invalid");
      const { POST } = await import("../route");
      expect((await POST(request(invoiceEvent()))).status).toBe(400);
    });
  });
});
