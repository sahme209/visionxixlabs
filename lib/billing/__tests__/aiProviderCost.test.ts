import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));
const { groupBy, rollup } = vi.hoisted(() => ({ groupBy: vi.fn(), rollup: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { aiCallLog: { groupBy } } }));
vi.mock("@/lib/billing/aiCallCostAttribution", () => ({ rollupAiCallCost: rollup }));

import { monthPeriod, providerCostForMonth } from "../aiProviderCost.server";

beforeEach(() => {
  groupBy.mockReset().mockResolvedValue([
    { model: "claude-x", _sum: { promptTokens: 10, completionTokens: 5 }, _count: { _all: 3 } },
    { model: "mystery", _sum: { promptTokens: 1, completionTokens: 1 }, _count: { _all: 2 } },
  ]);
  rollup.mockReset().mockResolvedValue({
    totalCents: 100,
    attributedCallCount: 1,
    unattributedCallCount: 1,
    perModel: [{ provider: "anthropic", modelId: "claude-x", cents: 100, callCount: 1 }],
  });
});

describe("monthPeriod", () => {
  it("handles a year boundary", () => {
    const p = monthPeriod(new Date("2027-01-01T00:20:00Z"), -1);
    expect(p.key).toBe("2026-12");
    expect(p.start.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(p.end.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });
});

describe("providerCostForMonth", () => {
  it("reads only the calendar month, summed in the database", async () => {
    const r = await providerCostForMonth("ws_a", new Date("2026-12-08T09:00:00Z"));
    const where = groupBy.mock.calls[0][0].where;
    expect(where.startedAt.gte.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(where.startedAt.lt.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(groupBy.mock.calls[0][0].by).toEqual(["model"]);
    expect(r).toEqual({ periodMonth: "2026-12", providerCostCents: 100, pricedCalls: 3, totalCalls: 5 });
  });
});
