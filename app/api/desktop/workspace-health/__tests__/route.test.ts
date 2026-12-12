import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ session: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.session }));
vi.mock("@/lib/security/workspaceHealthRead", () => ({ readWorkspaceHealth: m.read }));

import { GET } from "../route";

const req = () => new NextRequest("https://v19.test/api/desktop/workspace-health");
const scene = { tone: "ok", headline: "Every workspace check is clear", sub: "10 of 10 clear.", lines: [], unknown: [] };

beforeEach(() => {
  m.session.mockReset();
  m.read.mockReset();
  m.read.mockResolvedValue(scene);
});

describe("GET /api/desktop/workspace-health", () => {
  it("needs a desktop session, never an API key", async () => {
    m.session.mockResolvedValue(null);
    const res = await GET(req());
    expect(res.status).toBe(401);
    expect(m.session).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allowApiKey: false }));
    expect(m.read).not.toHaveBeenCalled();
  });

  it("is for owners and admins only", async () => {
    m.session.mockResolvedValue({ organizationId: "org1", userId: "u1", role: "member" });
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ ok: false, error: "workspace_owner_or_admin_required" });
    expect(m.read).not.toHaveBeenCalled();
  });

  it("returns the scene for an admin, uncached", async () => {
    m.session.mockResolvedValue({ organizationId: "org1", userId: "u1", role: "admin" });
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ ok: true, data: { scene } });
    expect(m.read).toHaveBeenCalledWith("org1");
  });

  it("says unavailable rather than clear when the read fails", async () => {
    m.session.mockResolvedValue({ organizationId: "org1", userId: "u1", role: "owner" });
    m.read.mockRejectedValue(new Error("db down"));
    const res = await GET(req());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, error: "workspace_health_unavailable" });
  });
});
