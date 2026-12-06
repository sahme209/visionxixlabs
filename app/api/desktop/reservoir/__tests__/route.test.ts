import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ resolve: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/billing/reservoirRead", () => ({ readReservoirDays: m.read }));

const req = () => new NextRequest("https://app.test/api/desktop/reservoir");

beforeEach(() => {
  vi.clearAllMocks();
  m.resolve.mockResolvedValue({ userId: "u1", organizationId: "org1" });
  m.read.mockResolvedValue({ days: [{ day: "2026-12-01", byTask: { "Agent runs": 120 } }] });
});

describe("desktop reservoir", () => {
  it("needs a desktop session, never an API key", async () => {
    const { GET } = await import("../route");
    m.resolve.mockResolvedValueOnce(null);
    expect((await GET(req())).status).toBe(401);
    expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allowApiKey: false, requiredScope: "pipeline:read" }));
    expect(m.read).not.toHaveBeenCalled();
  });
  it("reads only the session's workspace, stamps the read time and is never cached", async () => {
    const { GET } = await import("../route");
    const res = await GET(req());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(m.read).toHaveBeenCalledWith("org1", expect.any(Date));
    expect(body.data.days).toHaveLength(1);
    expect(typeof body.data.readAt).toBe("string");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });
  it("says unavailable when usage can't be read, instead of zero spend", async () => {
    const { GET } = await import("../route");
    m.read.mockResolvedValueOnce(null);
    expect((await GET(req())).status).toBe(503);
    m.read.mockRejectedValueOnce(new Error("db"));
    expect((await GET(req())).status).toBe(503);
  });
});
