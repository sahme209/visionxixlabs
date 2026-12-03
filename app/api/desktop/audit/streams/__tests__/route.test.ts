import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ resolve: vi.fn(), list: vi.fn(), upsert: vi.fn(), test: vi.fn(), remove: vi.fn() }));
vi.mock("@/lib/desktop/resolveRequestDesktopSession", () => ({ resolveRequestDesktopSession: m.resolve }));
vi.mock("@/lib/credentials/deployToken", () => ({ issuerUrl: () => "https://v19.test/api/oidc" }));
vi.mock("@/lib/audit/auditStreamAdmin", () => ({ listAuditStreams: m.list, upsertAuditStream: m.upsert, testAuditStream: m.test, removeAuditStream: m.remove }));

const req = (method: string, query = "", body?: unknown) => new NextRequest(`https://app.test/api/desktop/audit/streams${query}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  m.resolve.mockResolvedValue({ userId: "u1", organizationId: "org1" });
  m.list.mockResolvedValue({ status: 200, body: { ok: true, data: [{ name: "siem" }] } });
  m.upsert.mockResolvedValue({ status: 400, body: { ok: false, error: "token_required" } });
  m.test.mockResolvedValue({ status: 502, body: { ok: false, error: "test_not_accepted", detail: "http_401" } });
  m.remove.mockResolvedValue({ status: 200, body: { ok: true, data: { removed: "siem" } } });
});

describe("desktop audit streams", () => {
  it("needs a paired owner or admin session, never an API key", async () => {
    const { GET } = await import("../route");
    m.resolve.mockResolvedValueOnce(null);
    expect((await GET(req("GET"))).status).toBe(403);
    expect(m.resolve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allowApiKey: false, requireWorkspaceAdmin: true }));
    expect(m.list).not.toHaveBeenCalled();
  });
  it("lists streams with the destination kinds", async () => {
    const { GET } = await import("../route");
    const body = await (await GET(req("GET"))).json();
    expect(body.data.streams).toEqual([{ name: "siem" }]);
    expect(body.data.kinds.syslog.status).toBe("preview");
  });
  it("answers failures with a plain-language message", async () => {
    const { PUT, POST } = await import("../route");
    const saved = await PUT(req("PUT", "", { name: "siem", kind: "elastic", url: "https://es.example.com" }));
    expect(saved.status).toBe(400);
    expect((await saved.json()).message).toBe("This destination needs its token or API key.");
    expect(m.upsert).toHaveBeenCalledWith({ organizationId: "org1", userId: "u1", via: { surface: "desktop" } }, expect.objectContaining({ kind: "elastic" }));
    const tested = await POST(req("POST", "", { action: "test", name: "siem" }));
    expect(tested.status).toBe(502);
    expect((await tested.json()).message).toBe("The destination did not accept the test event (http_401).");
    expect((await POST(req("POST", "", { action: "other" }))).status).toBe(400);
  });
  it("removes a stream by name", async () => {
    const { DELETE } = await import("../route");
    expect((await DELETE(req("DELETE", "?name=siem"))).status).toBe(200);
    expect(m.remove).toHaveBeenCalledWith(expect.anything(), "siem");
  });
});
