// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ ctx: vi.fn(), origin: vi.fn(() => true), let: vi.fn() }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: m.origin }));
vi.mock("@/lib/onboarding/productionApprovers.server", () => ({ USER_ID_RE: /^[A-Za-z0-9_-]{1,64}$/, letApproveProduction: m.let }));
import { POST } from "../route";

const req = (body: unknown) => new NextRequest("http://localhost/api/control/approvers/production", { method: "POST", body: JSON.stringify(body) });
beforeEach(() => {
  vi.clearAllMocks();
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "owner", roles: ["owner"] });
  m.let.mockResolvedValue({ ok: true, groupName: "Production approvers", approvers: 3, changed: true });
});

it("lets an owner let a member approve Production", async () => {
  const res = await POST(req({ userId: "rev" }));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, data: { groupName: "Production approvers", approvers: 3, changed: true } });
  expect(m.let).toHaveBeenCalledWith({ organizationId: "o", actorUserId: "owner", isOwner: true, userId: "rev" });
});

it("passes an admin through as not an owner, and reports the refusal", async () => {
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "admin", roles: ["admin"] });
  m.let.mockResolvedValue({ ok: false, error: "workspace_owner_required", status: 403 });
  const res = await POST(req({ userId: "rev" }));
  expect(res.status).toBe(403);
  expect(m.let).toHaveBeenCalledWith(expect.objectContaining({ isOwner: false }));
});

it("refuses cross-origin, signed-out and malformed requests before changing anything", async () => {
  m.origin.mockReturnValueOnce(false);
  expect((await POST(req({ userId: "rev" }))).status).toBe(403);
  m.ctx.mockResolvedValueOnce({ isAuthenticated: false, roles: [] });
  expect((await POST(req({ userId: "rev" }))).status).toBe(403);
  expect((await POST(req({ userId: "../x" }))).status).toBe(400);
  expect((await POST(req({}))).status).toBe(400);
  expect(m.let).not.toHaveBeenCalled();
});
