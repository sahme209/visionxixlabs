import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), attention: vi.fn(), rollBackNow: vi.fn(), governed: vi.fn(), guard: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/desktop/currentGithubWriteAuthority", () => ({ createCurrentGithubWriteGuard: m.guard }));
vi.mock("@/lib/releaseops/governedRollback", () => ({ runGovernedRollback: m.governed }));
vi.mock("@/lib/watch/watchStore", () => ({ watchAttention: m.attention, rollBackNow: m.rollBackNow }));

import { GET, POST } from "../route";

const session = { id: "ds1", organizationId: "org1", userId: "u1", role: "member", credentialKind: "desktop_session" };
const req = (method: string, body?: unknown) => new NextRequest("https://v19.test/api/desktop/watch", { method, ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) });

beforeEach(() => { vi.clearAllMocks(); m.session.mockResolvedValue(session); });

it("lists unhealthy services for a desktop session only", async () => {
  m.attention.mockResolvedValue([{ serviceId: "svc1" }]);
  const res = await GET(req("GET"));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, data: { services: [{ serviceId: "svc1" }] } });
  expect(m.session).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredScope: "pipeline:read", allowApiKey: false }));
  expect(m.attention).toHaveBeenCalledWith("org1");
  m.session.mockResolvedValue(null);
  expect((await GET(req("GET"))).status).toBe(401);
});

it("rolls back as the person clicking through the governed desktop rollback, and needs deploy rights", async () => {
  m.governed.mockResolvedValue(Response.json({ ok: false, error: "deploy_approval_required" }, { status: 409 }));
  m.rollBackNow.mockImplementation(async (ctx: unknown, serviceId: string, rollback: (i: { organizationId: string; userId: string; executionId: string; idempotencyKey: string }) => Promise<{ outcome: string; detail: string | null; rollbackExecutionId: string | null }>) => {
    expect(ctx).toEqual({ organizationId: "org1", userId: "u1" });
    expect(serviceId).toBe("svc1");
    return { ok: true, ...(await rollback({ organizationId: "org1", userId: "u1", executionId: "dep_prev", idempotencyKey: "v19-watch-manual-t1" })) };
  });
  const res = await POST(req("POST", { action: "roll_back", serviceId: "svc1" }));
  expect(await res.json()).toEqual({ ok: true, data: { outcome: "rollback_waiting_approval", detail: "deploy_approval_required", rollbackExecutionId: null } });
  expect(m.session).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredCapability: "deploy:execute", allowApiKey: false }));
  const [inner, actor, makeGuard] = m.governed.mock.calls[0]!;
  expect(actor).toEqual({ organizationId: "org1", userId: "u1", source: "desktop" });
  expect((inner as Request).headers.get("idempotency-key")).toBe("v19-watch-manual-t1");
  expect(await (inner as Request).json()).toEqual({ executionId: "dep_prev" });
  makeGuard();
  expect(m.guard).toHaveBeenCalledWith(expect.anything(), session, expect.anything(), "deployment_dispatch");

  m.rollBackNow.mockResolvedValue({ ok: false, error: "already_rolling_back" });
  expect((await POST(req("POST", { action: "roll_back", serviceId: "svc1" }))).status).toBe(409);
  expect((await POST(req("POST", { action: "delete" }))).status).toBe(400);
  m.session.mockResolvedValue(null);
  expect((await POST(req("POST", { action: "roll_back", serviceId: "svc1" }))).status).toBe(401);
});
