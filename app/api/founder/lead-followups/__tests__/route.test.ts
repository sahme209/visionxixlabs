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
const put = (body: unknown) => PUT(new NextRequest("http://localhost/api/founder/lead-followups", { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) }));
beforeEach(() => { vi.clearAllMocks(); m.sameOrigin = true; m.founder.mockResolvedValue({ email: "founder@example.test" }); m.txFind.mockResolvedValue(null); m.updateMany.mockResolvedValue({ count: 1 }); });

describe("/api/founder/lead-followups", () => {
  it("is invisible to anyone who is not the founder", async () => {
    m.founder.mockResolvedValue(null);
    expect((await put({ leadId: "lead_1", answered: true, expectedVersion: 0 })).status).toBe(404);
    expect(m.txFind).not.toHaveBeenCalled();
  });
  it("saves who answered and when, with a revision", async () => {
    const body = await (await put({ leadId: "lead_abc123", answered: true, expectedVersion: 0 })).json();
    expect(body.data.version).toBe(1);
    expect(body.data.state.answered.lead_abc123.by).toBe("founder@example.test");
    expect(m.create.mock.calls[0][0].data).toMatchObject({ id: "lead-followups", version: 1 });
    expect(m.revision.mock.calls[0][0].data).toMatchObject({ blueprintId: "lead-followups", summary: "Answered: lead abc123" });
  });
  it("refuses a save made against an older version", async () => {
    m.txFind.mockResolvedValue({ version: 3, document: { answered: {} } });
    expect((await put({ leadId: "lead_1", answered: true, expectedVersion: 2 })).status).toBe(409);
    expect(m.updateMany).not.toHaveBeenCalled();
  });
  it("refuses bad bodies, oversized bodies and cross-origin calls", async () => {
    expect((await put({ leadId: "", answered: true, expectedVersion: 0 })).status).toBe(400);
    expect((await put({ leadId: "x", answered: true, expectedVersion: 0, extra: 1 })).status).toBe(400);
    expect((await put("{not json")).status).toBe(400);
    expect((await put("x".repeat(3_000))).status).toBe(413);
    m.sameOrigin = false;
    expect((await put({ leadId: "x", answered: true, expectedVersion: 0 })).status).toBe(403);
  });
});
