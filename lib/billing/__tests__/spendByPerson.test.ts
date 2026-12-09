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

describe("spend months and the chargeback CSV", () => {
  const now = new Date(Date.UTC(2026, 11, 9, 12));
  it("takes this month when none is given and the 12 before it, nothing else", async () => {
    const { spendMonth, spendMonthChoices } = await import("@/lib/billing/spendByPerson");
    expect(spendMonth(null, now)).toMatchObject({ key: "2026-12", current: true, label: "December 2026" });
    expect(spendMonth("2025-12", now)).toMatchObject({ key: "2025-12", current: false });
    expect(spendMonth("2025-12", now)!.end.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(spendMonth("2025-11", now)).toBeNull();
    expect(spendMonth("2027-01", now)).toBeNull();
    expect(spendMonth("2026-1", now)).toBeNull();
    const choices = spendMonthChoices(now);
    expect(choices).toHaveLength(13);
    expect(choices[0].key).toBe("2026-12");
    expect(choices[12].key).toBe("2025-12");
  });
  it("words a past month by name", async () => {
    const { spendByPerson } = await import("@/lib/billing/spendByPerson");
    const empty = spendByPerson({ rows: [], members: [], when: "in November 2026" });
    expect(empty.headline).toBe("No AI work has been charged in November 2026");
    const two = spendByPerson({ when: "in November 2026", rows: [{ triggeredBy: "a", settledCents: 900, settledCalls: 1, pendingCalls: 0 }, { triggeredBy: "b", settledCents: 100, settledCalls: 1, pendingCalls: 0 }], members: [{ userId: "a", email: "a@x.test" }, { userId: "b", email: "b@x.test" }] });
    expect(two.headline).toBe("a@x.test started 90% of the AI spend in November 2026");
  });
  it("writes one row per line plus a total, and never lets a cell run as a formula", async () => {
    const { spendByPerson, spendCsv, spendMonth } = await import("@/lib/billing/spendByPerson");
    const spend = spendByPerson({ rows: [{ triggeredBy: "a", settledCents: 50, settledCalls: 1, pendingCalls: 2 }, { triggeredBy: null, settledCents: 0, settledCalls: 0, pendingCalls: 1 }], members: [{ userId: "a", email: "=cmd@x.test" }] });
    const csv = spendCsv(spend, spendMonth("2026-12", now)!);
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("month,started_by,kind,settled_cents,settled_usd,share_percent,calls,calls_still_settling");
    expect(lines[1]).toBe("2026-12,'=cmd@x.test,member,50,0.50,100,3,2");
    expect(lines[2]).toBe("2026-12,Not recorded,unrecorded,0,0.00,0,1,1");
    expect(lines[3]).toBe("2026-12,Total,total,50,0.50,100,4,3");
  });
});
