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
const put = (body: unknown) => PUT(new NextRequest("http://localhost/api/founder/account-notes", { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) }));
const add = { organizationId: "org_abc123", op: "add_note", text: "Renewal talk in March.", expectedVersion: 0 };
beforeEach(() => { vi.clearAllMocks(); m.sameOrigin = true; m.founder.mockResolvedValue({ email: "founder@example.test" }); m.txFind.mockResolvedValue(null); m.updateMany.mockResolvedValue({ count: 1 }); });

describe("/api/founder/account-notes", () => {
  it("is invisible to anyone who is not the founder", async () => {
    m.founder.mockResolvedValue(null);
    expect((await put(add)).status).toBe(404);
    expect(m.txFind).not.toHaveBeenCalled();
  });
  it("adds a note with who and when, keeping a revision that names no note text", async () => {
    const body = await (await put(add)).json();
    expect(body.data.version).toBe(1);
    expect(body.data.account.notes[0]).toMatchObject({ by: "founder@example.test", text: "Renewal talk in March." });
    expect(body.data.account.notes[0].id).toMatch(/^n[0-9a-f]{16}$/);
    expect(m.revision.mock.calls[0][0].data.summary).toBe("Note added: workspace abc123");
  });
  it("sets tags, and refuses invalid ones without saving", async () => {
    const ok = await (await put({ organizationId: "org_abc123", op: "set_tags", tags: ["Design Partner", "design-partner"], expectedVersion: 0 })).json();
    expect(ok.data.account.tags).toEqual(["design-partner"]);
    vi.clearAllMocks(); m.txFind.mockResolvedValue(null); m.founder.mockResolvedValue({ email: "founder@example.test" });
    const bad = await put({ organizationId: "org_abc123", op: "set_tags", tags: ["<b>"], expectedVersion: 0 });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("tag_invalid");
    expect(m.create).not.toHaveBeenCalled();
  });
  it("refuses deleting a note that isn't there, and saves against an older version", async () => {
    expect((await (await put({ organizationId: "org_abc123", op: "delete_note", noteId: "nabcdef12", expectedVersion: 0 })).json()).error).toBe("note_not_found");
    m.txFind.mockResolvedValue({ version: 3, document: { accounts: {} } });
    expect((await put({ ...add, expectedVersion: 2 })).status).toBe(409);
  });
  it("refuses to save over a notes document it can't read", async () => {
    m.txFind.mockResolvedValue({ version: 1, document: { accounts: "broken" } });
    const res = await put({ ...add, expectedVersion: 1 });
    expect(res.status).toBe(503);
    expect(m.updateMany).not.toHaveBeenCalled();
  });
  it("refuses bad ids, extra fields, oversized bodies and cross-origin calls", async () => {
    expect((await put({ ...add, organizationId: "../x" })).status).toBe(400);
    expect((await put({ ...add, extra: 1 })).status).toBe(400);
    expect((await put("x".repeat(5_000))).status).toBe(413);
    m.sameOrigin = false;
    expect((await put(add)).status).toBe(403);
  });
});
