// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ founder: vi.fn(), sameOrigin: true, find: vi.fn(), txFind: vi.fn(), create: vi.fn(), updateMany: vi.fn(), revision: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/founder/founderAccess", () => ({ founderContext: m.founder }));
vi.mock("@/lib/auth/requestOrigin", () => ({ isSameOriginRequest: () => m.sameOrigin }));
vi.mock("@/lib/db", () => {
  const tx = { founderBlueprint: { findUnique: m.txFind, create: m.create, updateMany: m.updateMany }, founderBlueprintRevision: { create: m.revision } };
  return { prisma: { founderBlueprint: { findUnique: m.find }, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } };
});
import { GET, PUT } from "../route";
const put = (body: unknown) => PUT(new NextRequest("http://localhost/api/founder/checklist", { method: "PUT", body: JSON.stringify(body) }));
beforeEach(() => { vi.clearAllMocks(); m.sameOrigin = true; m.founder.mockResolvedValue({ email: "founder@example.test" }); m.find.mockResolvedValue(null); m.txFind.mockResolvedValue(null); m.updateMany.mockResolvedValue({ count: 1 }); });

describe("/api/founder/checklist", () => {
  it("is invisible to anyone who is not the founder", async () => {
    m.founder.mockResolvedValue(null);
    expect((await GET()).status).toBe(404);
    expect((await put({ key: "w9", done: true, expectedVersion: 0 })).status).toBe(404);
    expect(m.find).not.toHaveBeenCalled();
  });
  it("starts empty, then saves a dated change with a revision", async () => {
    expect((await (await GET()).json()).data).toEqual({ state: { done: {} }, version: 0 });
    const res = await put({ key: "w9", done: true, expectedVersion: 0 });
    const body = await res.json();
    expect(body.data.version).toBe(1);
    expect(body.data.state.done.w9.by).toBe("founder@example.test");
    expect(m.create.mock.calls[0][0].data).toMatchObject({ id: "owner-checklist", version: 1 });
    expect(m.revision.mock.calls[0][0].data).toMatchObject({ blueprintId: "owner-checklist", version: 1, summary: "Done: Fill in a W-9 for the company" });
  });
  it("updates an existing list only at the expected version", async () => {
    m.txFind.mockResolvedValue({ version: 2, document: { done: { w9: { at: "2026-11-30T00:00:00.000Z", by: "founder@example.test" } } } });
    const ok = await put({ key: "w9", done: false, expectedVersion: 2 });
    expect((await ok.json()).data).toEqual({ version: 3, state: { done: {} } });
    expect(m.updateMany.mock.calls[0][0].where).toEqual({ id: "owner-checklist", version: 2 });
    expect((await put({ key: "w9", done: true, expectedVersion: 1 })).status).toBe(409);
  });
  it("refuses unknown items, bad bodies and cross-origin calls", async () => {
    expect((await put({ key: "buy_a_yacht", done: true, expectedVersion: 0 })).status).toBe(422);
    expect((await put({ key: "w9", done: "yes", expectedVersion: 0 })).status).toBe(400);
    m.sameOrigin = false;
    expect((await put({ key: "w9", done: true, expectedVersion: 0 })).status).toBe(403);
  });
});
