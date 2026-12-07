import { beforeEach, describe, expect, it, vi } from "vitest";
import { mintApiKey } from "../apiKeyCrypto";

const h = vi.hoisted(() => ({ findMany: vi.fn(), update: vi.fn(), member: vi.fn(), revoke: vi.fn(), user: vi.fn(), count: vi.fn(), usage: vi.fn(), audit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/billing/isolatedApplication/runtime", () => ({ denyIsolatedUnsupportedOperation: () => undefined }));
vi.mock("@/lib/db", () => ({ prisma: { apiKey: { findMany: h.findMany, update: h.update, updateMany: h.revoke }, orgMembership: { findFirst: h.member }, user: { findFirst: h.user }, usageEvent: { count: h.count, create: h.usage } } }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: h.audit }));
vi.mock("@/lib/auth/platformAdmin", () => ({ isPlatformAdmin: (e: string) => e === "support@v19.test" }));
vi.mock("@/lib/rateLimit", () => ({ checkRateLimit: () => true }));
vi.mock("@/lib/billing/tenantBillingStore", () => ({ readBillingPlan: async () => ({ status: "active", tier: "team", pricingPlan: null }) }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: vi.fn() }));
import { authenticateApiKey, resetApiCallCountCacheForTests } from "../authenticateApiKey";

const key = mintApiKey("live");
const row = (allowedCidrs: string[]) => ({ id: "k1", organizationId: "o1", keyHash: key.keyHash, env: "live", scopes: ["pipeline:read"], expiresAt: null, revokedAt: null, allowedCidrs });
const call = (sourceIp: string | null) => authenticateApiKey({ authorizationHeader: `Bearer ${key.plaintext}`, sourceIp, requiredScope: "pipeline:read", correlationId: "c1", route: "GET /api/v1/test" });

describe("authenticateApiKey hot path", () => {
  beforeEach(() => { vi.clearAllMocks(); resetApiCallCountCacheForTests(); h.count.mockResolvedValue(0); h.update.mockResolvedValue({}); h.usage.mockResolvedValue({}); h.audit.mockResolvedValue(undefined); h.findMany.mockResolvedValue([row([])]); });

  it("counts the month's calls once and keeps a local tally after that", async () => {
    h.count.mockResolvedValue(41);
    expect((await call("8.8.8.8")).ok).toBe(true);
    expect((await call("8.8.8.8")).ok).toBe(true);
    expect((await call("8.8.8.8")).ok).toBe(true);
    expect(h.count).toHaveBeenCalledTimes(1);
    expect(h.usage).toHaveBeenCalledTimes(3);
  });

  it("still refuses once the cached tally reaches the monthly limit", async () => {
    h.count.mockResolvedValue(10_000_000);
    expect(await call("8.8.8.8")).toMatchObject({ ok: false, reason: "quota_exhausted", httpStatus: 429 });
  });

  it("a failed usage write never blocks a valid call", async () => {
    h.update.mockRejectedValue(new Error("db busy"));
    h.usage.mockRejectedValue(new Error("db busy"));
    expect(await call("8.8.8.8")).toMatchObject({ ok: true, organizationId: "o1" });
  });
});
