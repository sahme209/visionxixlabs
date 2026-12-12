import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({ findMany: vi.fn(), requests: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { approvalHandoff: { findMany: m.findMany }, deployApprovalRequest: { findMany: m.requests } } }));

import { RECHECK_MIN_GAP_MS, recheckHandoffsForCommit, runApprovalHandoffs } from "../handoffServer";

type Row = Parameters<NonNullable<Parameters<typeof runApprovalHandoffs>[1]>["check"] & object>[0];
const row = (id: string) => ({ id, status: "active" }) as unknown as Row;

beforeEach(() => { m.findMany.mockReset(); m.requests.mockReset(); delete process.env.V19_APPROVAL_HANDOFFS; });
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

describe("recheckHandoffsForCommit", () => {
  const SHA = "a".repeat(40);
  const now = new Date("2026-12-12T10:00:00Z");

  it("rechecks request and standing hand-offs covering a waiting deploy on that commit", async () => {
    m.requests.mockResolvedValue([{ id: "req1", organizationId: "org1", environmentId: "env1" }]);
    m.findMany.mockResolvedValue([row("h1"), row("h2")]);
    const check = vi.fn(async () => {});
    const result = await recheckHandoffsForCommit(SHA, now, { check });
    expect(result).toEqual({ checked: 2, failed: 0, skipped: 0 });
    expect(m.requests).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ commitSha: SHA, kind: "deploy", status: "pending" }) }));
    expect(m.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: "active", OR: [
      { scope: "request", requestId: { in: ["req1"] } },
      { scope: "standing", organizationId: "org1", environmentId: "env1" },
    ] } }));
  });

  it("skips a hand-off checked moments ago (a push finishes many checks at once)", async () => {
    m.requests.mockResolvedValue([{ id: "req1", organizationId: "org1", environmentId: "env1" }]);
    const recent = { ...row("h1"), lastCheckAt: new Date(now.getTime() - RECHECK_MIN_GAP_MS + 1000) } as unknown as Row;
    const older = { ...row("h2"), lastCheckAt: new Date(now.getTime() - RECHECK_MIN_GAP_MS - 1000) } as unknown as Row;
    m.findMany.mockResolvedValue([recent, older]);
    const check = vi.fn(async () => {});
    expect(await recheckHandoffsForCommit(SHA, now, { check })).toEqual({ checked: 1, failed: 0, skipped: 1 });
    expect(check).toHaveBeenCalledWith(older, now);
  });

  it("reads no hand-offs when no deploy waits on the commit, and nothing at all when switched off", async () => {
    m.requests.mockResolvedValue([]);
    expect(await recheckHandoffsForCommit(SHA, now)).toEqual({ checked: 0, failed: 0, skipped: 0 });
    expect(m.findMany).not.toHaveBeenCalled();
    process.env.V19_APPROVAL_HANDOFFS = "off";
    m.requests.mockClear();
    await recheckHandoffsForCommit(SHA, now);
    expect(m.requests).not.toHaveBeenCalled();
  });
});
