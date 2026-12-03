// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ ctx: vi.fn(), sameOrigin: true, findMany: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => m.sameOrigin }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { auditEvent: { findMany: m.findMany, create: m.create } } }));
import { GET, POST } from "../route";

const head = "b".repeat(64);
const post = (body: unknown) => POST(new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify(body) }));
beforeEach(() => {
  vi.clearAllMocks(); m.sameOrigin = true;
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "org1", userId: "u1", roles: ["viewer"] });
  m.findMany.mockResolvedValue([]);
  m.create.mockResolvedValue({});
});

describe("/api/control/onboarding/sample-deploy", () => {
  it("lets any member record it once, as an audit note in their own workspace", async () => {
    const res = await post({ headHash: head });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ recorded: true });
    expect(m.create.mock.calls[0][0].data).toMatchObject({ organizationId: "org1", actorUserId: "u1", kind: "onboarding.sample_deploy_completed" });
    m.findMany.mockResolvedValue([{}]);
    expect((await (await post({ headHash: head })).json()).data).toEqual({ recorded: false });
    expect(m.create).toHaveBeenCalledTimes(1);
  });
  it("refuses cross-origin, non-members and bad hashes", async () => {
    m.sameOrigin = false;
    expect((await post({ headHash: head })).status).toBe(403);
    m.sameOrigin = true;
    expect((await post({ headHash: "x" })).status).toBe(400);
    m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "org1", userId: "u1", roles: [] });
    expect((await post({ headHash: head })).status).toBe(403);
    expect(m.create).not.toHaveBeenCalled();
  });
  it("GET reports done, and 503 rather than not-done when the audit log can't be read", async () => {
    m.findMany.mockResolvedValue([{}]);
    expect((await (await GET()).json()).data).toEqual({ done: true });
    m.findMany.mockRejectedValue(new Error("down"));
    expect((await GET()).status).toBe(503);
  });
});
