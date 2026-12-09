import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { approvalHandoff: { findMany: m.findMany } } }));

import { runApprovalHandoffs } from "../handoffServer";

type Row = Parameters<NonNullable<Parameters<typeof runApprovalHandoffs>[1]>["check"] & object>[0];
const row = (id: string) => ({ id, status: "active" }) as unknown as Row;

beforeEach(() => { m.findMany.mockReset(); delete process.env.V19_APPROVAL_HANDOFFS; });
afterEach(() => { delete process.env.V19_APPROVAL_HANDOFFS; });

describe("runApprovalHandoffs", () => {
  it("checks every active hand-off, least recently checked first; one failing never stops the rest", async () => {
    m.findMany.mockResolvedValue([row("a"), row("b"), row("c")]);
    const seen: string[] = [];
    const check = vi.fn(async (r: Row) => { seen.push(r.id); if (r.id === "b") throw new Error("reach unreadable"); });
    const result = await runApprovalHandoffs(new Date(), { check });
    expect(seen).toEqual(["a", "b", "c"]);
    expect(result).toEqual({ checked: 3, failed: 1, deferred: 0 });
    expect(m.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: "active" }, orderBy: [{ lastCheckAt: { sort: "asc", nulls: "first" } }] }));
  });

  it("stops starting checks once its time is up and reports the rest as deferred", async () => {
    m.findMany.mockResolvedValue([row("a"), row("b"), row("c"), row("d")]);
    let now = 0;
    const check = vi.fn(async () => { now += 100_000; });
    const result = await runApprovalHandoffs(new Date(), { check, clock: () => now, budgetMs: 150_000 });
    expect(check).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ checked: 2, failed: 0, deferred: 2 });
  });

  it("when switched off, reads nothing and answers idle", async () => {
    process.env.V19_APPROVAL_HANDOFFS = "off";
    const result = await runApprovalHandoffs();
    expect(m.findMany).not.toHaveBeenCalled();
    expect(result).toMatchObject({ checked: 0, ran: false, skipped: expect.stringMatching(/^Paused: V19_APPROVAL_HANDOFFS is off/) });
  });
});
