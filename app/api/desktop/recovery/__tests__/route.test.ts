import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ resolve: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/releaseops/recoveryRead", () => ({ readRecovery: m.read }));

const req = () => new NextRequest("https://app.test/api/desktop/recovery");
const data = { incidents: [], days: 30, readAt: "2026-12-09T15:00:00.000Z" };

beforeEach(() => {
  vi.clearAllMocks();
  m.resolve.mockResolvedValue({ userId: "u1", organizationId: "org1" });
  m.read.mockResolvedValue(data);
});

describe("desktop recovery", () => {
  it("needs a desktop session, never an API key", async () => {
    const { GET } = await import("../route");
    m.resolve.mockResolvedValueOnce(null);
    expect((await GET(req())).status).toBe(401);
    expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allowApiKey: false, requiredScope: "pipeline:read" }));
    expect(m.read).not.toHaveBeenCalled();
  });
  it("reads only the session's workspace and is never cached", async () => {
    const { GET } = await import("../route");
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(m.read).toHaveBeenCalledWith("org1");
    expect((await res.json()).data).toEqual(data);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });
  it("says unavailable when the read fails, instead of no incidents", async () => {
    const { GET } = await import("../route");
    m.read.mockResolvedValueOnce(null);
    const res = await GET(req());
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("recovery_unavailable");
  });
});
