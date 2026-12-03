import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: { isAuthenticated: true, organizationId: "org1", userId: "u1", email: "a@example.test", roles: ["owner"] as string[] },
  feed: vi.fn(), repo: vi.fn(), env: vi.fn(), key: vi.fn(), count: vi.fn(), create: vi.fn(), del: vi.fn(), audit: vi.fn(),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: async () => m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: { imageFeed: { findFirst: m.feed }, repository: { findFirst: m.repo }, environment: { findFirst: m.env }, apiKey: { findFirst: m.key }, feedDeployTrigger: { count: m.count, create: m.create, deleteMany: m.del } } }));

const post = (fields: Record<string, string>) => new NextRequest("https://visionxixlabs.com/api/control/services/feed-triggers", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
const result = (res: Response) => new URL(res.headers.get("location")!).searchParams.get("feedTrigger");
const form = { action: "create", feedId: "f1", tagPattern: "v*", repository: "acme/api", environmentId: "env1", apiKeyId: "k1" };

beforeEach(() => {
  m.ctx.roles = ["owner"];
  m.feed.mockResolvedValue({ id: "f1" });
  m.repo.mockResolvedValue({ remoteOwner: "Acme", remoteName: "api" });
  m.env.mockResolvedValue({ id: "env1" });
  m.key.mockResolvedValue({ id: "k1", revokedAt: null, expiresAt: null, scopes: ["deploy:request"] });
  m.count.mockResolvedValue(0);
  m.create.mockResolvedValue({ id: "t1" });
  m.del.mockResolvedValue({ count: 1 });
});
afterEach(() => vi.resetAllMocks());

describe("POST /api/control/services/feed-triggers", () => {
  it("saves a trigger for the workspace's own feed, repository, environment and deploy key", async () => {
    const { POST } = await import("../route");
    const res = await POST(post(form));
    expect(res.status).toBe(303);
    expect(result(res)).toBe("created");
    expect(new URL(res.headers.get("location")!).hash).toBe("#image-feeds");
    expect(m.feed).toHaveBeenCalledWith({ where: { id: "f1", organizationId: "org1" }, select: { id: true } });
    expect(m.create).toHaveBeenCalledWith({ data: { organizationId: "org1", feedId: "f1", tagPattern: "v*", repositoryFullName: "Acme/api", environmentId: "env1", apiKeyId: "k1", createdByUserId: "u1" }, select: { id: true } });
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ entityRef: "feed_trigger:t1" }));
  });

  it("refuses bad patterns, another workspace's feed and keys without deploy scope", async () => {
    const { POST } = await import("../route");
    expect(result(await POST(post({ ...form, tagPattern: "v[0-9]" })))).toBe("invalid");
    m.feed.mockResolvedValueOnce(null);
    expect(result(await POST(post(form)))).toBe("invalid");
    m.key.mockResolvedValueOnce({ id: "k1", revokedAt: null, expiresAt: null, scopes: ["read"] });
    expect(result(await POST(post(form)))).toBe("key_unusable");
    m.count.mockResolvedValueOnce(30);
    expect(result(await POST(post(form)))).toBe("limit");
    expect(m.create).not.toHaveBeenCalled();
  });

  it("refuses non-admins and deletes only the workspace's own trigger", async () => {
    const { POST } = await import("../route");
    m.ctx.roles = ["operator"];
    expect((await POST(post(form))).status).toBe(403);
    m.ctx.roles = ["admin"];
    expect(result(await POST(post({ action: "delete", id: "t1" })))).toBe("deleted");
    expect(m.del).toHaveBeenCalledWith({ where: { id: "t1", organizationId: "org1" } });
  });
});
