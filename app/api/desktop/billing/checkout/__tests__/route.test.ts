import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  membership: vi.fn(), user: vi.fn(), verifyToken: vi.fn(), session: vi.fn(), touch: vi.fn(),
  access: vi.fn(), apiKey: vi.fn(), bootstrap: vi.fn(), start: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: { orgMembership: { findUnique: mocks.membership }, user: { findUnique: mocks.user } } }));
vi.mock("@/lib/desktop/desktopToken", () => ({ bearerFromHeader: (header: string | null) => header?.replace(/^Bearer /, "") ?? null, verifyDesktopToken: mocks.verifyToken }));
vi.mock("@/lib/desktop/desktopSession", () => ({ resolveActiveSession: mocks.session, touchDesktopSession: mocks.touch }));
vi.mock("@/lib/desktop/desktopCommercialAccess", () => ({ readDesktopCommercialAccess: mocks.access }));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: mocks.apiKey }));
vi.mock("@/lib/auth/ensurePersonalWorkspaceMembership", () => ({ ensurePersonalWorkspaceMembership: mocks.bootstrap }));
vi.mock("@/lib/billing/creditCheckoutStart", () => ({ startCreditCheckout: mocks.start }));
import { POST } from "../route";

const KEY = "desktop-credit-0123456789";
const request = (token = "paired-token", body: unknown = { sku: "ai_credits_small", organizationId: "org-other" }) => new NextRequest("https://visionxixlabs.com/api/desktop/billing/checkout", {
  method: "POST", headers: { authorization: `Bearer ${token}`, "idempotency-key": KEY, "content-type": "application/json" }, body: JSON.stringify(body),
});

describe("desktop credit checkout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyToken.mockReturnValue({ sessionId: "session-1" });
    mocks.session.mockResolvedValue({ id: "session-1", userId: "user-1", organizationId: "org-1" });
    mocks.membership.mockResolvedValue({ acceptedAt: new Date(), role: "owner" });
    mocks.user.mockResolvedValue({ email: "owner@northwind.test" });
    mocks.start.mockResolvedValue(NextResponse.json({ ok: true, url: "https://checkout.stripe.com/c/pay/test" }));
  });

  it.each(["read_only", "operator", "finance_viewer", "security_reviewer"])("refuses %s before any purchase starts", async (role) => {
    mocks.membership.mockResolvedValue({ acceptedAt: new Date(), role });
    expect((await POST(request())).status).toBe(401);
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("refuses API keys", async () => {
    expect((await POST(request("vxlk_test"))).status).toBe(401);
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it.each(["owner", "admin"])("starts the shared checkout for a current %s, bound to the session's workspace", async (role) => {
    mocks.membership.mockResolvedValue({ acceptedAt: new Date(), role });
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({ url: "https://checkout.stripe.com/c/pay/test" });
    const input = mocks.start.mock.calls[0][0];
    expect(input.context).toEqual({ organizationId: "org-1", userId: "user-1", email: "owner@northwind.test" });
    expect(input.idempotencyKey).toBe(KEY);
    // A workspace id in the body is dropped: the paired session decides the workspace.
    expect(input.body).toEqual({ sku: "ai_credits_small", acceptedTermsVersion: undefined });
    expect(input.successUrl).toBe("https://visionxixlabs.com/desktop/billing/return?credit=success");
    expect(input.cancelUrl).toBe("https://visionxixlabs.com/desktop/billing/return?credit=cancelled");
  });

  it("passes a refusal from the shared core through unchanged", async () => {
    mocks.start.mockResolvedValue(NextResponse.json({ ok: false, error: "credit_sales_closed", message: "Credit purchases are not open yet." }, { status: 503 }));
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe("credit_sales_closed");
  });

  it("fails closed when the buyer's email cannot be read", async () => {
    mocks.user.mockRejectedValue(new Error("outage"));
    expect((await POST(request())).status).toBe(503);
    expect(mocks.start).not.toHaveBeenCalled();
  });
});
