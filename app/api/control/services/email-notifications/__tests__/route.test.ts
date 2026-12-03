import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: { isAuthenticated: true, organizationId: "org1", userId: "u1", email: "a@example.test", roles: ["read_only"] as string[] },
  env: vi.fn(), find: vi.fn(), count: vi.fn(), upsert: vi.fn(), del: vi.fn(), audit: vi.fn(),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: async () => m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => true }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findFirst: m.env }, releaseEmailSubscription: { findUnique: m.find, count: m.count, upsert: m.upsert, deleteMany: m.del } } }));

const post = (fields: Array<[string, string]>) => new NextRequest("https://visionxixlabs.com/api/control/services/email-notifications", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
const result = (res: Response) => new URL(res.headers.get("location")!).searchParams.get("email");

beforeEach(() => {
  m.env.mockResolvedValue({ id: "prod" });
  m.find.mockResolvedValue(null);
  m.count.mockResolvedValue(0);
  m.upsert.mockResolvedValue({});
  m.del.mockResolvedValue({ count: 1 });
  m.audit.mockResolvedValue(undefined);
});
afterEach(() => vi.resetAllMocks());

describe("POST /api/control/services/email-notifications", () => {
  it("lets any member subscribe themselves, keeping only known events", async () => {
    const { POST } = await import("../route");
    const res = await POST(post([["action", "save"], ["environmentId", "prod"], ["events", "deploy_failed"], ["events", "spam"], ["events", "approval_requested"]]));
    expect(result(res)).toBe("saved");
    expect(new URL(res.headers.get("location")!).hash).toBe("#email-notifications");
    expect(m.env).toHaveBeenCalledWith({ where: { id: "prod", organizationId: "org1" }, select: { id: true } });
    expect(m.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId_userId_environmentId: { organizationId: "org1", userId: "u1", environmentId: "prod" } }, create: { organizationId: "org1", userId: "u1", environmentId: "prod", events: ["deploy_failed", "approval_requested"] } }));
  });
  it("removes a subscription, and treats saving no events as removing", async () => {
    const { POST } = await import("../route");
    expect(result(await POST(post([["action", "remove"], ["environmentId", ""]])))).toBe("removed");
    expect(result(await POST(post([["action", "save"], ["environmentId", ""]])))).toBe("removed");
    expect(m.del).toHaveBeenCalledWith({ where: { organizationId: "org1", userId: "u1", environmentId: "" } });
    expect(m.upsert).not.toHaveBeenCalled();
  });
  it("refuses another workspace's environment, the limit, and signed-out callers", async () => {
    const { POST } = await import("../route");
    m.env.mockResolvedValueOnce(null);
    expect(result(await POST(post([["environmentId", "other"], ["events", "deploy_failed"]])))).toBe("not_found");
    m.count.mockResolvedValueOnce(50);
    expect(result(await POST(post([["environmentId", ""], ["events", "deploy_failed"]])))).toBe("limit");
    expect(m.upsert).not.toHaveBeenCalled();
    m.ctx.isAuthenticated = false;
    expect((await POST(post([["environmentId", ""], ["events", "deploy_failed"]]))).status).toBe(401);
    m.ctx.isAuthenticated = true;
  });
});
