import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkoutImageUrl, checkoutItemName, createAddOnCheckoutSession, creditCheckoutMode, recoverAddOnCheckoutSession } from "../stripeHelper";

const { create, retrieve } = vi.hoisted(() => ({ create: vi.fn(), retrieve: vi.fn() }));
vi.mock("stripe", () => ({
  default: class {
    checkout = { sessions: { create, retrieve } };
  },
}));

const purchase = {
  purchaseId: "purchase_123",
  organizationId: "org_123",
  sku: "credit_pack",
  priceCents: 2000,
  displayName: "AI credits",
  email: "owner@example.com",
  successUrl: "https://example.com/account",
  cancelUrl: "https://example.com/plans",
  idempotencyKey: "purchase_123",
};
const sessionId = "cs_test_valid";
const checkoutUrl = "https://checkout.stripe.com/c/pay/cs_test_valid";
const metadata = {
  purpose: "axiom_ai_credit_add_on",
  addOnPurchaseId: purchase.purchaseId,
  organizationId: purchase.organizationId,
  sku: purchase.sku,
};

function openSession() {
  return {
    id: sessionId,
    url: checkoutUrl,
    livemode: false,
    mode: "payment",
    status: "open",
    payment_status: "unpaid",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    currency: "usd",
    amount_total: purchase.priceCents,
    client_reference_id: purchase.organizationId,
    metadata,
  };
}

describe("prepaid checkout binding", () => {
  beforeEach(() => {
    vi.stubEnv("AXIOM_STRIPE_MODE", "test");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fixture");
    vi.resetAllMocks();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("returns the exact bound hosted session on creation and recovery", async () => {
    create.mockResolvedValue(openSession());
    retrieve.mockResolvedValue(openSession());
    await expect(createAddOnCheckoutSession(purchase)).resolves.toEqual({ ok: true, url: checkoutUrl, sessionId });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      mode: "payment",
      client_reference_id: purchase.organizationId,
      metadata,
    }), { idempotencyKey: purchase.idempotencyKey });
    await expect(recoverAddOnCheckoutSession({ ...purchase, sessionId })).resolves.toBe(checkoutUrl);
    expect(retrieve).toHaveBeenCalledExactlyOnceWith(sessionId);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("shows a company buyer card only, with V19's name and icon on the line they pay for", async () => {
    create.mockResolvedValue(openSession());
    await createAddOnCheckoutSession({ ...purchase, displayName: "AI credits · small", priceCents: 1000 });
    const request = create.mock.calls[0]![0];
    expect(request.payment_method_types).toEqual(["card"]);
    expect(request.line_items[0].price_data.product_data).toMatchObject({ name: "V19 AI credit, $10", images: [expect.stringMatching(/^https:\/\/example\.com\/axiom-icon-[0-9a-f]+\.png$/)] });
    expect(checkoutItemName("AI credits · medium", 2550)).toBe("V19 AI credit, $25.50");
    expect(checkoutItemName("Auditor Room · Deloitte", 29900)).toBe("V19 Auditor Room · Deloitte");
    expect(checkoutItemName("V19 server web (small), 30 days", 2900)).toBe("V19 server web (small), 30 days");
    expect(checkoutImageUrl("http://localhost:3303/x")).toBeNull();
    expect(checkoutImageUrl("not a url")).toBeNull();
  });

  it.each([
    ["malformed session ID", { id: ["cs_test_valid"] }],
    ["live session", { livemode: true }],
    ["recurring session", { mode: "subscription" }],
    ["completed session", { status: "complete" }],
    ["paid session", { payment_status: "paid" }],
    ["expired session", { expires_at: 1 }],
    ["different currency", { currency: "eur" }],
    ["different price", { amount_total: purchase.priceCents - 1 }],
    ["different customer reference", { client_reference_id: "org_other" }],
    ["different organization metadata", { metadata: { ...metadata, organizationId: "org_other" } }],
    ["different purchase", { metadata: { ...metadata, addOnPurchaseId: "purchase_other" } }],
    ["different credit pack", { metadata: { ...metadata, sku: "other_pack" } }],
    ["different purpose", { metadata: { ...metadata, purpose: "other_purchase" } }],
    ["untrusted URL", { url: "https://checkout.stripe.com.example.com/pay" }],
  ])("withholds a checkout link for %s", async (_label, overrides) => {
    const response = { ...openSession(), ...overrides };
    create.mockResolvedValue(response);
    retrieve.mockResolvedValue(response);
    await expect(createAddOnCheckoutSession(purchase)).resolves.toMatchObject({ ok: false, outcome: "unknown" });
    await expect(recoverAddOnCheckoutSession({ ...purchase, sessionId })).resolves.toBeNull();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("withholds recovery if Stripe returns a different test session ID", async () => {
    retrieve.mockResolvedValue({ ...openSession(), id: "cs_test_other" });
    await expect(recoverAddOnCheckoutSession({ ...purchase, sessionId })).resolves.toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it("keeps live credit sales closed until both live approvals are set", async () => {
    vi.stubEnv("AXIOM_STRIPE_MODE", "live");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_fixture");
    expect(creditCheckoutMode()).toBeNull();
    await expect(createAddOnCheckoutSession(purchase)).resolves.toMatchObject({ ok: false, outcome: "not_dispatched" });
    vi.stubEnv("AXIOM_LIVE_BILLING_APPROVED", "true");
    expect(creditCheckoutMode()).toBeNull();
    vi.stubEnv("AXIOM_LIVE_AI_CREDITS_APPROVED", "true");
    expect(creditCheckoutMode()).toBe("live");
    expect(create).not.toHaveBeenCalled();
  });

  it("binds a live session only when live credit sales are open, and never a test session", async () => {
    vi.stubEnv("AXIOM_STRIPE_MODE", "live");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_fixture");
    vi.stubEnv("AXIOM_LIVE_BILLING_APPROVED", "true");
    vi.stubEnv("AXIOM_LIVE_AI_CREDITS_APPROVED", "true");
    const live = { ...openSession(), id: "cs_live_valid", url: "https://checkout.stripe.com/c/pay/cs_live_valid", livemode: true };
    create.mockResolvedValue(live);
    retrieve.mockResolvedValue(live);
    await expect(createAddOnCheckoutSession(purchase)).resolves.toEqual({ ok: true, url: live.url, sessionId: "cs_live_valid" });
    await expect(recoverAddOnCheckoutSession({ ...purchase, sessionId: "cs_live_valid" })).resolves.toBe(live.url);
    create.mockResolvedValue(openSession());
    await expect(createAddOnCheckoutSession(purchase)).resolves.toMatchObject({ ok: false, outcome: "unknown" });
    await expect(recoverAddOnCheckoutSession({ ...purchase, sessionId })).resolves.toBeNull();
  });
});
