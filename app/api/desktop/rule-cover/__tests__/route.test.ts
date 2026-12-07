import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ resolve: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/releaseops/ruleCoverRead", () => ({ readRuleCover: m.read }));

const req = () => new NextRequest("https://app.test/api/desktop/rule-cover");
const data = { repositories: [{ id: "r", name: "acme/web" }], environments: [{ id: "e", name: "Production", tier: "prod" }], rules: [] };

beforeEach(() => {
  vi.clearAllMocks();
  m.resolve.mockResolvedValue({ userId: "u1", organizationId: "org1" });
  m.read.mockResolvedValue(data);
});

describe("desktop rule cover", () => {
  it("needs a desktop session, never an API key", async () => {
    const { GET } = await import("../route");
    m.resolve.mockResolvedValueOnce(null);
    expect((await GET(req())).status).toBe(401);
    expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allowApiKey: false, requiredScope: "pipeline:read" }));
    expect(m.read).not.toHaveBeenCalled();
  });
  it("reads only the session's workspace, says when it was read and is never cached", async () => {
    const { GET } = await import("../route");
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(m.read).toHaveBeenCalledWith("org1");
    const body = await res.json();
    expect(body.data).toMatchObject(data);
    expect(Number.isNaN(Date.parse(body.data.readAt))).toBe(false);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });
  it("says unavailable when the read fails, instead of no rules", async () => {
    const { GET } = await import("../route");
    m.read.mockResolvedValueOnce(null);
    const res = await GET(req());
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("rule_cover_unavailable");
  });
});
