import { describe, expect, it, vi } from "vitest";
import { spendByPerson, spendMoney } from "@/lib/billing/spendByPerson";

const members = [{ userId: "u_dana", email: "dana@acme.test" }, { userId: "u_lee", email: "lee@acme.test" }];

describe("who started this month's AI spend", () => {
  it("sums settled charges per member, biggest first, with shares", () => {
    const s = spendByPerson({ members, rows: [
      { triggeredBy: "u_lee", settledCents: 300, settledCalls: 3, pendingCalls: 0 },
      { triggeredBy: "u_dana", settledCents: 900, settledCalls: 9, pendingCalls: 2 },
    ] });
    expect(s.lines.map((l) => [l.label, l.settledCents, l.share, l.calls, l.pendingCalls])).toEqual([
      ["dana@acme.test", 900, 75, 11, 2],
      ["lee@acme.test", 300, 25, 3, 0],
    ]);
    expect(s.headline).toBe("dana@acme.test started 75% of this month's AI spend");
    expect(s.sub).toContain("2 calls are still waiting for a final cost");
    expect(s.people).toBe(2);
  });

  it("keeps unrecorded calls apart and never shares them out", () => {
    const s = spendByPerson({ members, rows: [
      { triggeredBy: null, settledCents: 500, settledCalls: 5, pendingCalls: 0 },
      { triggeredBy: "operator:support@v19.test", settledCents: 100, settledCalls: 1, pendingCalls: 0 },
      { triggeredBy: "u_dana", settledCents: 400, settledCalls: 4, pendingCalls: 0 },
    ] });
    const unrecorded = s.lines.find((l) => l.kind === "unrecorded");
    expect(unrecorded).toMatchObject({ label: "Not recorded", settledCents: 600, calls: 6 });
    expect(s.lines.find((l) => l.kind === "member")?.settledCents).toBe(400);
    expect(s.sub).toContain("6 calls have no recorded starter");
    expect(s.headline).toBe("$10.00 of AI spend this month, started by 1 person");
  });

  it("names scheduled work and people who left without guessing who they were", () => {
    const s = spendByPerson({ members, rows: [
      { triggeredBy: "system:watch", settledCents: 50, settledCalls: 2, pendingCalls: 0 },
      { triggeredBy: "u_gone", settledCents: 70, settledCalls: 1, pendingCalls: 0 },
    ] });
    expect(s.lines.map((l) => [l.kind, l.label])).toEqual([["former", "Someone who left the workspace"], ["automated", "V19 on a schedule"]]);
    expect(s.lines.some((l) => l.label.includes("u_gone"))).toBe(false);
  });

  it("matches a starter recorded as an email", () => {
    const s = spendByPerson({ members, rows: [{ triggeredBy: "Dana@Acme.test", settledCents: 10, settledCalls: 1, pendingCalls: 0 }] });
    expect(s.lines[0]).toMatchObject({ kind: "member", label: "dana@acme.test" });
  });

  it("never prices pending calls and says when nothing has settled", () => {
    const s = spendByPerson({ members, rows: [{ triggeredBy: "u_dana", settledCents: 0, settledCalls: 0, pendingCalls: 3 }] });
    expect(s.totalCents).toBe(0);
    expect(s.lines[0].share).toBeNull();
    expect(s.headline).toBe("3 AI calls this month, none settled yet");
  });

  it("says plainly when there is nothing this month", () => {
    const s = spendByPerson({ members, rows: [] });
    expect(s.lines).toEqual([]);
    expect(s.headline).toBe("No AI work has been charged this month");
  });

  it("formats small and large amounts", () => {
    expect(spendMoney(0)).toBe("$0.00");
    expect(spendMoney(42)).toBe("42¢");
    expect(spendMoney(1234)).toBe("$12.34");
  });
});

describe("spend reader", () => {
  it("answers null instead of throwing when usage can't be read", async () => {
    vi.resetModules();
    vi.doMock("@/lib/db", () => ({ prisma: { orgMembership: { findMany: async () => [] }, user: { findMany: async () => [] } } }));
    const { readSpendByPerson } = await import("@/lib/billing/spendByPersonFacts");
    await expect(readSpendByPerson("org_1", new Date())).resolves.toBeNull();
    vi.doUnmock("@/lib/db");
  });

  it("counts only settled money and pending calls from the grouped rows", async () => {
    vi.resetModules();
    vi.doMock("@/lib/db", () => ({ prisma: {
      usageEvent: { groupBy: async () => [
        { triggeredBy: "u_dana", billingStatus: "settled", _sum: { billedCents: 120 }, _count: { _all: 2 } },
        { triggeredBy: "u_dana", billingStatus: "pending", _sum: { billedCents: 999 }, _count: { _all: 1 } },
        { triggeredBy: "u_dana", billingStatus: "failed", _sum: { billedCents: 500 }, _count: { _all: 4 } },
      ] },
      orgMembership: { findMany: async () => [{ userId: "u_dana" }] },
      user: { findMany: async () => [{ id: "u_dana", email: "dana@acme.test" }] },
    } }));
    const { readSpendByPerson } = await import("@/lib/billing/spendByPersonFacts");
    const s = await readSpendByPerson("org_1", new Date());
    expect(s?.lines).toEqual([expect.objectContaining({ label: "dana@acme.test", settledCents: 120, calls: 3, pendingCalls: 1 })]);
    vi.doUnmock("@/lib/db");
  });
});
