import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: vi.fn(), authorized: vi.fn(), audit: vi.fn(),
  db: { workspaceApiKeyPolicy: { findUnique: vi.fn(), upsert: vi.fn() }, apiKey: { findMany: vi.fn() } },
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/axiom/workspaceAuthority", () => ({ authorizedForOrganization: m.authorized }));
vi.mock("@/lib/db", () => ({ prisma: m.db }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));

const put = (body: unknown) => new NextRequest("https://app.test/api/control/api-keys/policy", { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

beforeEach(() => {
  vi.clearAllMocks();
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "org-1", sessionUserId: "u1", email: "owner@example.test" });
  m.authorized.mockResolvedValue(true);
  m.audit.mockResolvedValue(true);
  m.db.workspaceApiKeyPolicy.findUnique.mockResolvedValue(null);
  m.db.workspaceApiKeyPolicy.upsert.mockResolvedValue({});
  m.db.apiKey.findMany.mockResolvedValue([{ id: "k1", name: "ci", env: "live", createdAt: new Date(), expiresAt: new Date(Date.now() + 60 * 86_400_000), revokedAt: null, allowedCidrs: [] }]);
});

describe("API key policy route", () => {
  it("only owners and admins read or change it", async () => {
    const { GET, PUT } = await import("../route");
    m.authorized.mockResolvedValue(false);
    expect((await GET()).status).toBe(403);
    expect((await PUT(put({ maxDays: 7 }))).status).toBe(403);
    expect(m.db.workspaceApiKeyPolicy.upsert).not.toHaveBeenCalled();
  });

  it("tightening saves, is audited, and lists keys made before it", async () => {
    const { PUT } = await import("../route");
    m.db.workspaceApiKeyPolicy.findUnique.mockResolvedValueOnce(null).mockResolvedValue({ maxDays: 14, requireCidrsLive: true });
    const res = await PUT(put({ maxDays: 14, requireCidrsLive: true }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, changed: true, policy: { maxDays: 14, requireCidrsLive: true } });
    expect(body.outsideLine).toContain("ci (lasts longer and no IP ranges)");
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "api_key.policy_tightened", detailJson: { before: { maxDays: null, requireCidrsLive: false }, after: { maxDays: 14, requireCidrsLive: true } } }));
  });

  it("loosening is its own audit kind, which raises a security alert", async () => {
    const { PUT } = await import("../route");
    m.db.workspaceApiKeyPolicy.findUnique.mockResolvedValue({ maxDays: 7, requireCidrsLive: true });
    await PUT(put({ maxDays: 30, requireCidrsLive: true }));
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "api_key.policy_loosened" }));
  });

  it("refuses a bad limit, and says so when the policy can't be read", async () => {
    const { GET, PUT } = await import("../route");
    expect((await PUT(put({ maxDays: 120 }))).status).toBe(400);
    m.db.workspaceApiKeyPolicy.findUnique.mockRejectedValue(new Error("db down"));
    expect((await GET()).status).toBe(503);
    expect((await PUT(put({ maxDays: 7 }))).status).toBe(503);
    expect(m.db.workspaceApiKeyPolicy.upsert).not.toHaveBeenCalled();
  });

  it("a missing table reads as no policy", async () => {
    const { GET } = await import("../route");
    m.db.workspaceApiKeyPolicy.findUnique.mockRejectedValue(Object.assign(new Error("missing"), { code: "P2021" }));
    expect(await (await GET()).json()).toMatchObject({ ok: true, policy: { maxDays: null, requireCidrsLive: false }, outsideLine: null });
  });
});
