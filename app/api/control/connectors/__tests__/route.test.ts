// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  ctx: vi.fn(), sameOrigin: vi.fn(() => true),
  read: vi.fn(async () => ({ status: 200, body: { ok: true, data: { connectors: [], custom: [] } } })),
  run: vi.fn(async () => ({ status: 200, body: { ok: true, data: {} } })),
}));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: m.sameOrigin }));
vi.mock("@/lib/integrations/connectorMarketplace/connectorHttp", () => ({ readConnectorBoard: m.read, runConnectorAction: m.run }));
import { GET, POST } from "../route";

const url = "http://localhost/api/control/connectors";
const post = (body: string) => new NextRequest(url, { method: "POST", body });
const admin = { isAuthenticated: true, organizationId: "o", userId: "u", roles: ["admin"] };

beforeEach(() => { vi.clearAllMocks(); m.ctx.mockResolvedValue(admin); m.sameOrigin.mockReturnValue(true); });

it("reads the board as the signed-in member, with manage rights only for owners and admins", async () => {
  expect((await GET()).status).toBe(200);
  expect(m.read).toHaveBeenCalledWith({ organizationId: "o", userId: "u", canManage: true });
  m.ctx.mockResolvedValue({ ...admin, roles: ["operator"] });
  await GET();
  expect(m.read).toHaveBeenLastCalledWith({ organizationId: "o", userId: "u", canManage: false });
});

it("refuses people outside the workspace", async () => {
  m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "o", userId: "u", roles: [] });
  const res = await GET();
  expect(res.status).toBe(403);
  expect((await res.json()).error).toBe("workspace_membership_required");
  expect(m.read).not.toHaveBeenCalled();
});

it("passes actions through the shared handler", async () => {
  const res = await POST(post(JSON.stringify({ action: "set_mode", connectorId: "linear", mode: "ask" })));
  expect(res.status).toBe(200);
  expect(m.run).toHaveBeenCalledWith({ organizationId: "o", userId: "u", canManage: true }, { action: "set_mode", connectorId: "linear", mode: "ask" });
  expect(res.headers.get("Cache-Control")).toBe("private, no-store");
});

it("refuses cross-site posts and oversized bodies before doing anything", async () => {
  m.sameOrigin.mockReturnValue(false);
  expect((await POST(post("{}"))).status).toBe(403);
  m.sameOrigin.mockReturnValue(true);
  expect((await POST(post(JSON.stringify({ action: "request", note: "x".repeat(9000) })))).status).toBe(400);
  expect(m.run).not.toHaveBeenCalled();
});

it("hands unreadable JSON to the shared handler, which answers invalid_payload", async () => {
  await POST(post("not json"));
  expect(m.run).toHaveBeenCalledWith(expect.anything(), null);
});
