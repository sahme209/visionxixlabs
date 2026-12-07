// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ founder: vi.fn(), sameOrigin: true, txFind: vi.fn(), create: vi.fn(), updateMany: vi.fn(), revision: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/founder/founderAccess", () => ({ founderContext: m.founder }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => m.sameOrigin }));
vi.mock("@/lib/db", () => {
  const tx = { founderBlueprint: { findUnique: m.txFind, create: m.create, updateMany: m.updateMany }, founderBlueprintRevision: { create: m.revision } };
  return { prisma: { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } };
});
import { PUT } from "../route";
const put = (body: unknown) => PUT(new NextRequest("http://localhost/api/founder/outreach-log", { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) }));
const ok = { organizationId: "org_abc123", action: "quiet-paying", contacted: true, expectedVersion: 0 };
beforeEach(() => { vi.clearAllMocks(); m.sameOrigin = true; m.founder.mockResolvedValue({ email: "founder@example.test" }); m.txFind.mockResolvedValue(null); m.updateMany.mockResolvedValue({ count: 1 }); });

describe("/api/founder/outreach-log", () => {
  it("is invisible to anyone who is not the founder", async () => {
    m.founder.mockResolvedValue(null);
    expect((await put(ok)).status).toBe(404);
    expect(m.txFind).not.toHaveBeenCalled();
  });
  it("saves who contacted the account, for which reason, with a revision", async () => {
    const body = await (await put(ok)).json();
    expect(body.data.version).toBe(1);
    expect(body.data.log.contacted.org_abc123).toMatchObject({ by: "founder@example.test", action: "quiet-paying" });
    expect(m.revision.mock.calls[0][0].data).toMatchObject({ blueprintId: "outreach-log", summary: "Contacted: workspace abc123 (quiet-paying)" });
  });
  it("refuses a save made against an older version", async () => {
    m.txFind.mockResolvedValue({ version: 3, document: { contacted: {} } });
    expect((await put({ ...ok, expectedVersion: 2 })).status).toBe(409);
    expect(m.updateMany).not.toHaveBeenCalled();
  });
  it("refuses bad ids, bad actions, extra fields, oversized bodies and cross-origin calls", async () => {
    expect((await put({ ...ok, organizationId: "../x" })).status).toBe(400);
    expect((await put({ ...ok, action: "Drop Table" })).status).toBe(400);
    expect((await put({ ...ok, extra: 1 })).status).toBe(400);
    expect((await put({ ...ok, expectedVersion: -1 })).status).toBe(400);
    expect((await put("x".repeat(3_000))).status).toBe(413);
    m.sameOrigin = false;
    expect((await put(ok)).status).toBe(403);
  });
});
