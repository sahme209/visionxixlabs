import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

const { groupBy, upsert, rollup } = vi.hoisted(() => ({
  groupBy: vi.fn(),
  upsert: vi.fn(),
  rollup: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: { aiCallLog: { groupBy }, workspaceUsageSummary: { upsert } },
}));
vi.mock("@/lib/billing/aiCallCostAttribution", () => ({ rollupAiCallCost: rollup }));
vi.mock("@/lib/billing/aiBillingMargin", () => ({ applyMargin: (c: number) => c * 2 }));

import { periodsToRebuild, runAiCostRollup } from "../aiCostRollup.server";

type Where = { organizationId?: string; startedAt: { gte: Date; lt?: Date } };

beforeEach(() => {
  groupBy.mockReset();
  upsert.mockReset().mockResolvedValue({});
  rollup.mockReset().mockResolvedValue({
    totalCents: 100,
    attributedCallCount: 1,
    unattributedCallCount: 0,
    perModel: [{ provider: "anthropic", modelId: "claude-x", cents: 100, callCount: 1 }],
  });
});

function activeOrgs(orgs: string[]) {
  groupBy.mockImplementation(async (args: { by: string[]; where: Where }) => {
    if (args.by[0] === "organizationId") return orgs.map((organizationId) => ({ organizationId, _count: { _all: 1 } }));
    return [
      { model: "claude-x", _sum: { promptTokens: 10, completionTokens: 5 }, _count: { _all: 3 } },
      { model: "mystery", _sum: { promptTokens: 1, completionTokens: 1 }, _count: { _all: 2 } },
    ];
  });
}

describe("periodsToRebuild", () => {
  it("rebuilds only this month after the 2nd", () => {
    expect(periodsToRebuild(new Date("2026-12-08T01:25:00Z")).map((p) => p.key)).toEqual(["2026-12"]);
  });
  it("also closes last month on the 1st, across a year boundary", () => {
    const p = periodsToRebuild(new Date("2027-01-01T01:25:00Z"));
    expect(p.map((x) => x.key)).toEqual(["2027-01", "2026-12"]);
    expect(p[1].start.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(p[1].end.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });
});

describe("runAiCostRollup — round 46", () => {
  it("counts only calls from the 1st of the month, never last month's", async () => {
    activeOrgs(["ws_a"]);
    const now = Date.parse("2026-12-08T01:25:00Z");
    await runAiCostRollup({ clock: () => now });
    const monthCall = groupBy.mock.calls.find((c) => c[0].by[0] === "model")![0];
    expect(monthCall.where.startedAt.gte.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(monthCall.where.startedAt.lt.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("sums in the database (no row cap) and counts only priced calls", async () => {
    activeOrgs(["ws_a"]);
    await runAiCostRollup({ clock: () => Date.parse("2026-12-08T01:25:00Z") });
    const data = upsert.mock.calls[0][0].update;
    expect(data.aiCostCents).toBe(100);
    expect(data.totalCostCents).toBe(200);
    expect(data.aiInvocationCount).toBe(3);
    expect(data.aiInputTokens).toBe(BigInt(11));
    expect(data.aiOutputTokens).toBe(BigInt(6));
  });

  it("closes out the previous month on the 1st", async () => {
    activeOrgs(["ws_a"]);
    const r = await runAiCostRollup({ clock: () => Date.parse("2026-12-01T01:25:00Z") });
    expect(r.rolledUp).toBe(2);
    expect(upsert.mock.calls.map((c) => c[0].where.organizationId_periodMonth.periodMonth)).toEqual(["2026-12", "2026-11"]);
  });

  it("one failing workspace does not stop the others", async () => {
    activeOrgs(["ws_a", "ws_b"]);
    upsert.mockRejectedValueOnce(new Error("boom"));
    const r = await runAiCostRollup({ clock: () => Date.parse("2026-12-08T01:25:00Z") });
    expect(r).toMatchObject({ rolledUp: 1, errored: 1, deferred: 0 });
  });

  it("leaves the rest for the next run when the budget runs out", async () => {
    activeOrgs(["ws_a", "ws_b", "ws_c"]);
    let t = Date.parse("2026-12-08T01:25:00Z");
    const r = await runAiCostRollup({ clock: () => (t += 1000), budgetMs: 2500 });
    expect(r.rolledUp).toBeGreaterThan(0);
    expect(r.deferred).toBeGreaterThan(0);
    expect(r.rolledUp + r.deferred).toBe(3);
  });
});
