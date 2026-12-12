import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  resolve: vi.fn(), mint: vi.fn(), event: vi.fn(), unenrolled: vi.fn(),
  db: {
    apiKey: { findMany: vi.fn(), count: vi.fn(), updateMany: vi.fn() },
    user: { findFirst: vi.fn() },
    agentGatewayRequest: { updateMany: vi.fn() },
    workspaceApiKeyPolicy: { findUnique: vi.fn() },
  },
}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/db", () => ({ prisma: m.db }));
vi.mock("@/lib/security/mintApiKeyRecord", () => ({ mintApiKeyRecord: m.mint }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.event }));
vi.mock("@/lib/governance/intelligence/enrolledRefusal", () => ({ workspaceUnenrolled: m.unenrolled }));

const admin = { id: "s1", userId: "u1", organizationId: "org-1", credentialKind: "desktop_session", role: "admin", capabilities: [] };
const post = (body: unknown) => new NextRequest("https://app.test/api/desktop/api-keys", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const get = () => new NextRequest("https://app.test/api/desktop/api-keys");

beforeEach(() => {
  vi.clearAllMocks();
  m.resolve.mockResolvedValue(admin);
  m.unenrolled.mockResolvedValue(true);
  m.db.user.findFirst.mockResolvedValue({ email: "admin@example.test" });
  m.db.apiKey.count.mockResolvedValue(0);
  m.db.apiKey.findMany.mockResolvedValue([{ id: "k1", name: "ci", prefix: "vxl_live_ab", scopes: ["governance:read"] }]);
  m.db.apiKey.updateMany.mockResolvedValue({ count: 1 });
  m.db.agentGatewayRequest.updateMany.mockResolvedValue({ count: 0 });
  m.db.workspaceApiKeyPolicy.findUnique.mockResolvedValue(null);
  m.mint.mockResolvedValue({ apiKeyId: "k2", prefix: "vxl_live_cd", env: "live", scopes: ["secrets:read"], expiresAt: new Date("2027-01-01"), plaintext: "vxl_live_cd_secret" });
});

describe("desktop API keys", () => {
  it("needs a paired owner or admin session, never an API key", async () => {
    const { GET } = await import("../route");
    m.resolve.mockResolvedValueOnce(null);
    expect((await GET(get())).status).toBe(403);
    expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allowApiKey: false, requireWorkspaceAdmin: true }));
    expect(m.db.apiKey.findMany).not.toHaveBeenCalled();
  });

  it("lists this workspace's keys without their secrets", async () => {
    const { GET } = await import("../route");
    const res = await GET(get());
    expect(await res.json()).toMatchObject({ ok: true, data: { apiKeys: [{ id: "k1" }] } });
    const query = m.db.apiKey.findMany.mock.calls[0][0];
    expect(query.where).toEqual({ organizationId: "org-1" });
    expect(Object.keys(query.select)).not.toContain("hashedKey");
  });

  it("mints under the self-service policy and returns the secret once", async () => {
    const { POST } = await import("../route");
    const res = await POST(post({ name: "deploy", scopes: ["secrets:read"], expiresInDays: 30, env: "live" }));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ ok: true, data: { apiKey: { id: "k2", plaintext: "vxl_live_cd_secret" } } });
    expect(m.mint).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "org-1", createdBy: "admin@example.test", scopes: ["secrets:read"] }));
  });

  it("refuses wildcard or platform scopes, too many keys and enrolled workspaces", async () => {
    const { POST } = await import("../route");
    expect(await (await POST(post({ name: "x", scopes: ["*"], expiresInDays: 30 }))).json()).toMatchObject({ error: "scope_not_allowed" });
    m.db.apiKey.count.mockResolvedValueOnce(20);
    expect((await POST(post({ name: "x", scopes: ["governance:read"], expiresInDays: 30 }))).status).toBe(409);
    m.unenrolled.mockResolvedValueOnce(false);
    expect(await (await POST(post({ name: "x", scopes: ["governance:read"], expiresInDays: 30 }))).json()).toMatchObject({ error: "governance_enrolled_credential_increase" });
    expect(m.mint).not.toHaveBeenCalled();
  });

  it("follows the workspace's own key policy: shorter keys and IP ranges on live keys", async () => {
    const { POST } = await import("../route");
    m.db.workspaceApiKeyPolicy.findUnique.mockResolvedValue({ maxDays: 14, requireCidrsLive: true });
    expect(await (await POST(post({ name: "x", scopes: ["governance:read"], expiresInDays: 30, env: "live", allowedIps: "203.0.113.0/24" }))).json()).toMatchObject({ error: "expiry_over_workspace_limit" });
    expect(await (await POST(post({ name: "x", scopes: ["governance:read"], expiresInDays: 14, env: "live" }))).json()).toMatchObject({ error: "ip_ranges_required" });
    expect(m.mint).not.toHaveBeenCalled();
    // No expiry chosen: the policy's limit, not V19's 30 days. A test key needs no ranges.
    expect((await POST(post({ name: "x", scopes: ["governance:read"], env: "test" }))).status).toBe(201);
    const expiresAt = (m.mint.mock.calls[0]![0] as { expiresAt: Date }).expiresAt.getTime();
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(14 * 86_400_000 + 1000);
  });

  it("makes no key when the key policy can't be read", async () => {
    const { POST } = await import("../route");
    m.db.workspaceApiKeyPolicy.findUnique.mockRejectedValue(new Error("db down"));
    const res = await POST(post({ name: "x", scopes: ["governance:read"], expiresInDays: 7 }));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "api_key_policy_unavailable" });
    expect(m.mint).not.toHaveBeenCalled();
  });

  it("revokes only this workspace's key, cancels its pending requests and audits it", async () => {
    const { DELETE } = await import("../[id]/route");
    const res = await DELETE(new NextRequest("https://app.test/api/desktop/api-keys/k1", { method: "DELETE" }), { params: Promise.resolve({ id: "k1" }) });
    expect(res.status).toBe(200);
    expect(m.db.apiKey.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "k1", organizationId: "org-1", revokedAt: null } }));
    expect(m.db.agentGatewayRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: "org-1", apiKeyId: "k1" }) }));
    expect(m.event).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "api_key.revoked", subjectId: "k1", actorUserId: "u1" }));
    m.db.apiKey.updateMany.mockResolvedValueOnce({ count: 0 });
    expect((await DELETE(new NextRequest("https://app.test/api/desktop/api-keys/other", { method: "DELETE" }), { params: Promise.resolve({ id: "other" }) })).status).toBe(404);
  });
});
