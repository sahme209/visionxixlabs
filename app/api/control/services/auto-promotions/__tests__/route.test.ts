import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: { isAuthenticated: true, organizationId: "org1", userId: "u1", email: "a@example.test", roles: ["owner"] as string[] },
  repo: vi.fn(), envs: vi.fn(), key: vi.fn(), count: vi.fn(), create: vi.fn(), del: vi.fn(), audit: vi.fn(),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: async () => m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: { repository: { findFirst: m.repo }, environment: { findMany: m.envs }, apiKey: { findFirst: m.key }, autoPromotionRule: { count: m.count, create: m.create, deleteMany: m.del } } }));

const post = (fields: Record<string, string>) => new NextRequest("https://visionxixlabs.com/api/control/services/auto-promotions", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
const result = (res: Response) => new URL(res.headers.get("location")!).searchParams.get("promotion");
const form = { action: "create", repository: "acme/api", fromEnvironmentId: "staging", toEnvironmentId: "prod", soakMinutes: "30", apiKeyId: "k1" };

beforeEach(() => {
  m.ctx.roles = ["owner"];
  m.repo.mockResolvedValue({ remoteOwner: "Acme", remoteName: "api" });
  m.envs.mockResolvedValue([{ id: "staging" }, { id: "prod" }]);
  m.key.mockResolvedValue({ id: "k1", revokedAt: null, expiresAt: null, scopes: ["deploy:request"] });
  m.count.mockResolvedValue(0);
  m.create.mockResolvedValue({ id: "r1" });
  m.del.mockResolvedValue({ count: 1 });
});
afterEach(() => vi.resetAllMocks());

describe("POST /api/control/services/auto-promotions", () => {
  it("saves a rule between two of the workspace's environments", async () => {
    const { POST } = await import("../route");
    const res = await POST(post(form));
    expect(res.status).toBe(303);
    expect(result(res)).toBe("created");
    expect(new URL(res.headers.get("location")!).hash).toBe("#auto-promotion");
    expect(m.envs).toHaveBeenCalledWith({ where: { organizationId: "org1", id: { in: ["staging", "prod"] } }, select: { id: true } });
    expect(m.create).toHaveBeenCalledWith({ data: { organizationId: "org1", repositoryFullName: "Acme/api", fromEnvironmentId: "staging", toEnvironmentId: "prod", soakMinutes: 30, apiKeyId: "k1", createdByUserId: "u1" }, select: { id: true } });
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ entityRef: "auto_promotion:r1" }));
  });

  it("refuses same-environment rules, foreign environments, bad soak times and keys without deploy scope", async () => {
    const { POST } = await import("../route");
    expect(result(await POST(post({ ...form, toEnvironmentId: "staging" })))).toBe("invalid");
    expect(result(await POST(post({ ...form, soakMinutes: "5000" })))).toBe("invalid");
    m.envs.mockResolvedValueOnce([{ id: "staging" }]);
    expect(result(await POST(post(form)))).toBe("invalid");
    m.key.mockResolvedValueOnce({ id: "k1", revokedAt: new Date(), expiresAt: null, scopes: ["deploy:request"] });
    expect(result(await POST(post(form)))).toBe("key_unusable");
    m.count.mockResolvedValueOnce(30);
    expect(result(await POST(post(form)))).toBe("limit");
    expect(m.create).not.toHaveBeenCalled();
  });

  it("refuses non-admins and deletes only the workspace's own rule", async () => {
    const { POST } = await import("../route");
    m.ctx.roles = ["operator"];
    expect((await POST(post(form))).status).toBe(403);
    m.ctx.roles = ["admin"];
    expect(result(await POST(post({ action: "delete", id: "r1" })))).toBe("deleted");
    expect(m.del).toHaveBeenCalledWith({ where: { id: "r1", organizationId: "org1" } });
  });
});
