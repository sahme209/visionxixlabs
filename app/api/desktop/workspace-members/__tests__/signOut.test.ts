// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ resolve: vi.fn(), own: vi.fn(), signOut: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/db", () => ({ prisma: { orgMembership: { findUnique: m.own } } }));
vi.mock("@/lib/auth/workspaceSignOutServer", () => ({ workspaceSignOut: { signOut: m.signOut } }));
import { POST } from "../sign-out/route";

const req = (body: unknown) => new NextRequest("https://app.test/api/desktop/workspace-members/sign-out", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

beforeEach(() => {
  vi.clearAllMocks();
  // A time-limited elevation shows on the session; the membership row is what decides.
  m.resolve.mockResolvedValue({ userId: "me", organizationId: "org-1", role: "owner" });
  m.own.mockResolvedValue({ role: "admin", acceptedAt: new Date(0) });
  m.signOut.mockResolvedValue({ ok: true, desktopSessionsEnded: 2 });
});

it("requires a desktop session with members:manage", async () => {
  m.resolve.mockResolvedValueOnce(null);
  expect((await POST(req({ userId: "op" }))).status).toBe(401);
  expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredCapability: "members:manage", allowApiKey: false }));
  expect(m.signOut).not.toHaveBeenCalled();
});

it("signs a member out with the membership role, not an elevation", async () => {
  const res = await POST(req({ userId: "op" }));
  expect(await res.json()).toEqual({ ok: true, data: { desktopSessionsEnded: 2 } });
  expect(m.signOut).toHaveBeenCalledWith("org-1", { userId: "me", role: "admin" }, { userId: "op" });
});

it("passes everyone through and returns the service's refusal", async () => {
  m.signOut.mockResolvedValueOnce({ ok: false, error: "owner_required_for_everyone", status: 403 });
  const res = await POST(req({ everyone: true }));
  expect(res.status).toBe(403);
  expect((await res.json()).error).toBe("owner_required_for_everyone");
  expect(m.signOut).toHaveBeenCalledWith("org-1", expect.anything(), "everyone");
});

it("refuses a missing member id and reports an outage plainly", async () => {
  expect((await POST(req({}))).status).toBe(400);
  m.own.mockRejectedValueOnce(new Error("down"));
  expect((await POST(req({ userId: "op" }))).status).toBe(503);
  m.signOut.mockRejectedValueOnce(new Error("down"));
  expect((await POST(req({ userId: "op" }))).status).toBe(503);
});
