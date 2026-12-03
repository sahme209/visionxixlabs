import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ ctx: vi.fn(), sameOrigin: vi.fn(), list: vi.fn(), upsert: vi.fn(), test: vi.fn(), remove: vi.fn() }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: m.sameOrigin }));
vi.mock("@/lib/credentials/deployToken", () => ({ issuerUrl: () => "https://v19.test/api/oidc" }));
vi.mock("@/lib/audit/auditStreamAdmin", () => ({ listAuditStreams: m.list, upsertAuditStream: m.upsert, testAuditStream: m.test, removeAuditStream: m.remove }));

const req = (method: string, query = "", body?: unknown) => new NextRequest(`https://app.test/api/control/audit-streams${query}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const owner = { isAuthenticated: true, organizationId: "org1", userId: "u1", roles: ["owner"] };

beforeEach(() => {
  vi.clearAllMocks();
  m.ctx.mockResolvedValue(owner);
  m.sameOrigin.mockReturnValue(true);
  m.list.mockResolvedValue({ status: 200, body: { ok: true, data: [] } });
  m.upsert.mockResolvedValue({ status: 200, body: { ok: true, data: { name: "siem" } } });
  m.test.mockResolvedValue({ status: 200, body: { ok: true, data: { accepted: true, eventId: "v19-test-1" } } });
  m.remove.mockResolvedValue({ status: 200, body: { ok: true, data: { removed: "siem" } } });
});

describe("cockpit audit streams", () => {
  it("is for owners and admins only", async () => {
    const { GET, PUT } = await import("../route");
    m.ctx.mockResolvedValue({ ...owner, roles: ["member"] });
    expect((await GET()).status).toBe(403);
    expect((await PUT(req("PUT", "", { name: "x" }))).status).toBe(403);
    expect(m.list).not.toHaveBeenCalled();
    expect(m.upsert).not.toHaveBeenCalled();
  });
  it("lists streams with the destination kinds and their honest verification labels", async () => {
    const { GET } = await import("../route");
    const body = await (await GET()).json();
    expect(body.ok).toBe(true);
    expect(body.kinds.http.status).toBe("standard");
    expect(body.kinds.elastic.status).toBe("preview");
    expect(body.kinds.syslog.status).toBe("preview");
    expect(body.issuer).toBe("https://v19.test/api/oidc");
  });
  it("refuses cross-origin writes before touching anything", async () => {
    const { PUT, POST, DELETE } = await import("../route");
    m.sameOrigin.mockReturnValue(false);
    expect((await PUT(req("PUT", "", { name: "x" }))).status).toBe(403);
    expect((await POST(req("POST", "?action=test&name=x"))).status).toBe(403);
    expect((await DELETE(req("DELETE", "?name=x"))).status).toBe(403);
    expect(m.upsert).not.toHaveBeenCalled();
    expect(m.test).not.toHaveBeenCalled();
    expect(m.remove).not.toHaveBeenCalled();
  });
  it("saves, tests and removes as the cockpit user", async () => {
    const { PUT, POST, DELETE } = await import("../route");
    expect((await PUT(req("PUT", "", { name: "siem", kind: "syslog", url: "tls://siem.example.com:6514" }))).status).toBe(200);
    expect(m.upsert).toHaveBeenCalledWith({ organizationId: "org1", userId: "u1", via: { surface: "cockpit" } }, { name: "siem", kind: "syslog", url: "tls://siem.example.com:6514" });
    expect((await POST(req("POST", "?action=test&name=siem"))).status).toBe(200);
    expect(m.test).toHaveBeenCalledWith(expect.objectContaining({ organizationId: "org1" }), "siem");
    expect((await POST(req("POST", "?action=nope&name=siem"))).status).toBe(400);
    expect((await DELETE(req("DELETE", "?name=siem"))).status).toBe(200);
    expect(m.remove).toHaveBeenCalledWith(expect.anything(), "siem");
  });
  it("rejects a malformed or oversized body", async () => {
    const { PUT } = await import("../route");
    expect((await PUT(new NextRequest("https://app.test/api/control/audit-streams", { method: "PUT", body: "{not json" }))).status).toBe(400);
    expect((await PUT(req("PUT", "", { name: "x".repeat(9000) }))).status).toBe(413);
    expect(m.upsert).not.toHaveBeenCalled();
  });
});
