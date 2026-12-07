// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), read: vi.fn(), write: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/flags/v19/flagsHttp", () => ({
  canChangeFlags: (roles: string[]) => roles.some(r => ["owner", "admin", "operator"].includes(r)),
  readFlagsHttp: m.read,
  writeFlagsHttp: m.write,
}));

import { GET, POST } from "../route";

const post = (body: unknown) => POST(new NextRequest("http://x/api/desktop/flags", { method: "POST", body: JSON.stringify(body) }));
const operator = { userId: "u1", organizationId: "org1", role: "operator", capabilities: ["deploy:execute"] };
const viewer = { userId: "u2", organizationId: "org1", role: "viewer", capabilities: [] };

describe("GET /api/desktop/flags", () => {
  beforeEach(() => { vi.clearAllMocks(); m.read.mockResolvedValue({ status: 200, body: { ok: true, data: { canChange: false, flags: [] } } }); });

  it("reads the workspace's flags with the session's change right", async () => {
    m.session.mockResolvedValue(operator);
    expect((await GET(new NextRequest("http://x/api/desktop/flags"))).status).toBe(200);
    expect(m.read).toHaveBeenCalledWith({ organizationId: "org1", userId: "u1", canChange: true });
    expect(m.session).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredScope: "release_gate:read", allowApiKey: false }));
  });

  it("does not offer changes to members who can't change flags", async () => {
    m.session.mockResolvedValue(viewer);
    await GET(new NextRequest("http://x/api/desktop/flags"));
    expect(m.read).toHaveBeenCalledWith(expect.objectContaining({ canChange: false }));
  });

  it("does not offer changes when the session can't deploy", async () => {
    m.session.mockResolvedValue({ ...operator, capabilities: [] });
    await GET(new NextRequest("http://x/api/desktop/flags"));
    expect(m.read).toHaveBeenCalledWith(expect.objectContaining({ canChange: false }));
  });

  it("needs a desktop session", async () => {
    m.session.mockResolvedValue(null);
    expect((await GET(new NextRequest("http://x/api/desktop/flags"))).status).toBe(401);
  });
});

describe("POST /api/desktop/flags", () => {
  beforeEach(() => { vi.clearAllMocks(); m.write.mockResolvedValue({ status: 200, body: { ok: true, data: { id: "fl1" } } }); });

  it("passes a flip to the shared governed path with a session that can deploy", async () => {
    m.session.mockResolvedValue(operator);
    const body = { action: "flip", flagKey: "new-checkout", environment: "production", enabled: true, reason: "Launch the new checkout" };
    expect((await post(body)).status).toBe(200);
    expect(m.write).toHaveBeenCalledWith({ organizationId: "org1", userId: "u1", canChange: true }, body);
    expect(m.session).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requiredScope: "pipeline:trigger", requiredCapability: "deploy:execute", requireWorkspaceMembership: true, allowApiKey: false }));
  });

  it("keeps creating flags in the cockpit", async () => {
    m.session.mockResolvedValue(operator);
    const res = await post({ action: "create", key: "x", name: "X" });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe("action_invalid");
    expect(m.write).not.toHaveBeenCalled();
  });

  it("needs a desktop session that can deploy", async () => {
    m.session.mockResolvedValue(null);
    expect((await post({ action: "cancel", flipId: "fl1" })).status).toBe(401);
    expect(m.write).not.toHaveBeenCalled();
  });
});
