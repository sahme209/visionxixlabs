import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: { isAuthenticated: true, organizationId: "org1", userId: "u1", email: "a@example.test", roles: ["admin"] as string[] },
  repo: vi.fn(), env: vi.fn(), key: vi.fn(), count: vi.fn(), create: vi.fn(), del: vi.fn(), audit: vi.fn(),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: async () => m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: {
  repository: { findFirst: m.repo }, environment: { findFirst: m.env }, apiKey: { findFirst: m.key },
  pushDeployTrigger: { count: m.count, create: m.create, deleteMany: m.del },
} }));

function post(fields: Record<string, string>) {
  const body = new URLSearchParams(fields);
  return new NextRequest("https://visionxixlabs.com/api/control/services/git-triggers", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://visionxixlabs.com" }, body });
}
const create = { action: "create", repository: "acme/api", branch: "main", environmentId: "env1", event: "push", apiKeyId: "k1" };
const result = (res: Response) => new URL(res.headers.get("location")!).searchParams.get("trigger");

beforeEach(() => {
  m.ctx.roles = ["admin"];
  m.repo.mockResolvedValue({ remoteOwner: "acme", remoteName: "api" });
  m.env.mockResolvedValue({ id: "env1" });
  m.key.mockResolvedValue({ id: "k1", revokedAt: null, expiresAt: null, scopes: ["deploy:request"] });
  m.count.mockResolvedValue(0);
  m.create.mockResolvedValue({ id: "t1" });
  m.del.mockResolvedValue({ count: 1 });
});
afterEach(() => vi.resetAllMocks());

describe("POST /api/control/services/git-triggers", () => {
  it("saves a trigger scoped to the workspace and audits it", async () => {
    const { POST } = await import("../route");
    const res = await POST(post(create));
    expect(res.status).toBe(303);
    expect(result(res)).toBe("created");
    expect(new URL(res.headers.get("location")!).hash).toBe("#git-triggers");
    expect(m.create).toHaveBeenCalledWith({ data: { organizationId: "org1", repositoryFullName: "acme/api", branch: "main", environmentId: "env1", event: "push", workflowName: null, apiKeyId: "k1", createdByUserId: "u1" }, select: { id: true } });
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ entityRef: "git_trigger:t1", detail: expect.objectContaining({ kind: "git_trigger.create" }) }));
    expect(m.env.mock.calls[0][0].where).toEqual({ id: "env1", organizationId: "org1" });
  });

  it("keeps the workflow name only for workflow triggers", async () => {
    const { POST } = await import("../route");
    await POST(post({ ...create, event: "workflow_success", workflowName: "CI" }));
    expect(m.create.mock.calls[0][0].data).toMatchObject({ event: "workflow_success", workflowName: "CI" });
    await POST(post({ ...create, workflowName: "CI" }));
    expect(m.create.mock.calls[1][0].data.workflowName).toBeNull();
  });

  it("refuses members who are not owners or admins", async () => {
    m.ctx.roles = ["operator"];
    const { POST } = await import("../route");
    const res = await POST(post(create));
    expect(res.status).toBe(403);
    expect(m.create).not.toHaveBeenCalled();
  });

  it("refuses keys that can't deploy, unknown repositories and environments, and bad branches", async () => {
    const { POST } = await import("../route");
    m.key.mockResolvedValueOnce({ id: "k1", revokedAt: null, expiresAt: null, scopes: ["*"] });
    expect(result(await POST(post(create)))).toBe("key_unusable");
    m.key.mockResolvedValueOnce({ id: "k1", revokedAt: new Date(), expiresAt: null, scopes: ["deploy:request"] });
    expect(result(await POST(post(create)))).toBe("key_unusable");
    m.repo.mockResolvedValueOnce(null);
    expect(result(await POST(post(create)))).toBe("invalid");
    m.env.mockResolvedValueOnce(null);
    expect(result(await POST(post(create)))).toBe("invalid");
    expect(result(await POST(post({ ...create, branch: "a..b" })))).toBe("invalid");
    m.count.mockResolvedValueOnce(50);
    expect(result(await POST(post(create)))).toBe("limit");
    expect(m.create).not.toHaveBeenCalled();
  });

  it("deletes only the workspace's own trigger", async () => {
    const { POST } = await import("../route");
    expect(result(await POST(post({ action: "delete", id: "t1" })))).toBe("deleted");
    expect(m.del).toHaveBeenCalledWith({ where: { id: "t1", organizationId: "org1" } });
    m.del.mockResolvedValueOnce({ count: 0 });
    expect(result(await POST(post({ action: "delete", id: "t9" })))).toBe("not_found");
  });

  it("reports unavailable storage without changing anything", async () => {
    m.count.mockRejectedValueOnce(new Error("db"));
    const { POST } = await import("../route");
    expect(result(await POST(post(create)))).toBe("unavailable");
  });
});
