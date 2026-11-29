// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ session: vi.fn(), unlink: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/enterprise/enterpriseService", async (orig) => ({ ...(await orig<object>()), unlinkWorkspace: m.unlink, createEnterprise: m.create }));
import * as Root from "../route";
import * as Unlink from "../[id]/workspaces/[organizationId]/route";

const req = (url: string, init: { method?: string; body?: string } = {}) => new NextRequest(`https://visionxixlabs.com${url}`, { ...init, headers: { authorization: "Bearer d", "content-type": "application/json" } });
beforeEach(() => { vi.clearAllMocks(); m.session.mockResolvedValue({ userId: "u1", organizationId: "ws_a", role: "owner" }); });

describe("enterprise routes", () => {
  it("need a paired desktop session with workspace membership (no API keys)", async () => {
    m.session.mockResolvedValueOnce(null);
    expect((await Root.GET(req("/api/desktop/enterprise"))).status).toBe(401);
    expect(m.session).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allowApiKey: false, requireWorkspaceMembership: true }));
  });
  it("passes the session's workspace and role, never a body-supplied one", async () => {
    m.create.mockResolvedValue({ ok: true, data: { id: "e1", name: "Acme" } });
    await Root.POST(req("/api/desktop/enterprise", { method: "POST", body: JSON.stringify({ name: "Acme", organizationId: "ws_other", workspaceRole: "owner" }) }));
    expect(m.create).toHaveBeenCalledWith(expect.anything(), { userId: "u1", organizationId: "ws_a", workspaceRole: "owner", name: "Acme" });
  });
  it("maps 'current' to the session's own workspace when leaving", async () => {
    m.unlink.mockResolvedValue({ ok: true, data: { unlinked: true } });
    await Unlink.DELETE(req("/api/desktop/enterprise/e1/workspaces/current", { method: "DELETE" }), { params: Promise.resolve({ id: "e1", organizationId: "current" }) });
    expect(m.unlink).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ targetOrganizationId: "ws_a" }));
  });
  it("turns a concurrent double link into a 409", async () => {
    m.create.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "P2002" }));
    expect((await Root.POST(req("/api/desktop/enterprise", { method: "POST", body: "{}" }))).status).toBe(409);
  });
});
