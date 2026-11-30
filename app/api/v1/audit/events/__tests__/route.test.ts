// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ auth: vi.fn(), findMany: vi.fn() }));
vi.mock("@/lib/security/authenticateApiKey", () => ({ authenticateApiKey: m.auth }));
vi.mock("@/lib/db", () => ({ prisma: { secureAuditRecord: { findMany: m.findMany }, auditEvent: { findMany: async () => [] } } }));
import { GET } from "../route";
import { encodeCursor } from "@/lib/audit/auditLogCursor";

const row = (id: string, at: string) => ({ id, occurredAt: new Date(at), action: "desktop.revoke", outcome: "success", actorKind: "user", actorUserId: "u1", entityRef: "desktop_session:s", correlationId: "c", source: "live", errorCode: null });
const call = (q = "", accept = "application/json") => GET(new NextRequest(`https://visionxixlabs.com/api/v1/audit/events${q}`, { headers: { authorization: "Bearer k", accept } }));
beforeEach(() => { vi.clearAllMocks(); m.auth.mockResolvedValue({ ok: true, organizationId: "org1", apiKeyId: "key1" }); m.findMany.mockResolvedValue([]); });

describe("GET /api/v1/audit/events", () => {
  it("requires audit:read", async () => {
    m.auth.mockResolvedValueOnce({ ok: false, reason: "insufficient_scope", httpStatus: 403, requiredScope: "audit:read" });
    expect((await call()).status).toBe(403);
    expect(m.auth).toHaveBeenCalledWith(expect.objectContaining({ requiredScope: "audit:read" }));
  });
  it("returns the key's workspace events oldest first with a cursor to continue", async () => {
    m.findMany.mockResolvedValue([row("a1", "2026-11-28T10:00:00.000Z"), row("a2", "2026-11-28T10:00:00.000Z")]);
    const body = await (await call("?limit=2")).json();
    expect(body).toMatchObject({ ok: true, hasMore: true, nextCursor: encodeCursor({ at: new Date("2026-11-28T10:00:00.000Z"), id: "a2" }) });
    expect(body.events[0]).toMatchObject({ id: "a1", occurredAt: "2026-11-28T10:00:00.000Z", action: "desktop.revoke" });
    expect(m.findMany.mock.calls[0][0]).toMatchObject({ where: { organizationId: "org1" }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }], take: 2 });
    expect(m.findMany.mock.calls[0][0].select).not.toHaveProperty("detail");
  });
  it("continues after a cursor, keeps the cursor when nothing is new, and serves NDJSON", async () => {
    const cursor = encodeCursor({ at: new Date("2026-11-28T10:00:00.000Z"), id: "a2" });
    const empty = await (await call(`?cursor=${cursor}`)).json();
    expect(empty).toMatchObject({ events: [], nextCursor: cursor, hasMore: false });
    expect(m.findMany.mock.calls[0][0].where).toMatchObject({ organizationId: "org1", OR: expect.any(Array) });
    m.findMany.mockResolvedValue([row("a3", "2026-11-28T11:00:00.000Z")]);
    const nd = await call("", "application/x-ndjson");
    expect(nd.headers.get("content-type")).toBe("application/x-ndjson");
    expect(nd.headers.get("x-next-cursor")).toBeTruthy();
    expect((await nd.text()).trim().split("\n")).toHaveLength(1);
  });
  it("refuses bad cursors, limits and times", async () => {
    expect((await call("?cursor=bad!")).status).toBe(400);
    expect((await call("?limit=5000")).status).toBe(400);
    expect((await call("?since=yesterday")).status).toBe(400);
  });
});
