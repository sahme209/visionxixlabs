import { beforeEach, describe, expect, it, vi } from "vitest";
import { mintApiKey } from "../apiKeyCrypto";

const h = vi.hoisted(() => ({ findMany: vi.fn(), update: vi.fn(), count: vi.fn(), usage: vi.fn(), audit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/billing/isolatedApplication/runtime", () => ({ denyIsolatedUnsupportedOperation: () => undefined }));
vi.mock("@/lib/db", () => ({ prisma: { apiKey: { findMany: h.findMany, update: h.update }, usageEvent: { count: h.count, create: h.usage } } }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: h.audit }));
vi.mock("@/lib/rateLimit", () => ({ checkRateLimit: () => true }));
vi.mock("@/lib/billing/tenantBillingStore", () => ({ readBillingPlan: async () => ({ status: "active", tier: "team", pricingPlan: null }) }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: vi.fn() }));
import { authenticateApiKey } from "../authenticateApiKey";

const key = mintApiKey("live");
const row = (allowedCidrs: string[]) => ({ id: "k1", organizationId: "o1", keyHash: key.keyHash, env: "live", scopes: ["pipeline:read"], expiresAt: null, revokedAt: null, allowedCidrs });
const call = (sourceIp: string | null) => authenticateApiKey({ authorizationHeader: `Bearer ${key.plaintext}`, sourceIp, requiredScope: "pipeline:read", correlationId: "c1", route: "GET /api/v1/test" });

describe("authenticateApiKey IP allowlist", () => {
  beforeEach(() => { vi.clearAllMocks(); h.count.mockResolvedValue(0); h.update.mockResolvedValue({}); h.usage.mockResolvedValue({}); h.audit.mockResolvedValue(undefined); });
  it("keeps keys without ranges working from any address", async () => {
    h.findMany.mockResolvedValue([row([])]);
    expect(await call("8.8.8.8")).toMatchObject({ ok: true, organizationId: "o1" });
  });
  it("accepts a source inside the ranges", async () => {
    h.findMany.mockResolvedValue([row(["203.0.113.0/24"])]);
    expect((await call("203.0.113.40")).ok).toBe(true);
  });
  it("refuses and audits a source outside the ranges, or an unknown source", async () => {
    h.findMany.mockResolvedValue([row(["203.0.113.0/24"])]);
    expect(await call("198.51.100.1")).toEqual({ ok: false, reason: "ip_not_allowed", httpStatus: 403 });
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "workforce.api_key_denied", detail: expect.objectContaining({ reason: "ip_not_allowed" }) }));
    expect(await call(null)).toMatchObject({ ok: false, reason: "ip_not_allowed" });
    expect(h.update).not.toHaveBeenCalled();
  });
});
