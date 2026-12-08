import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));
const { groupBy, upsert } = vi.hoisted(() => ({ groupBy: vi.fn(), upsert: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { usageEvent: { groupBy }, workspaceUsageSummary: { upsert } } }));

import { rebuildUsageSummary } from "../rebuildUsageSummary";

beforeEach(() => {
  upsert.mockReset().mockResolvedValue({});
  groupBy.mockReset().mockImplementation(async (args: { by: string[] }) =>
    args.by[0] === "organizationId"
      ? [{ organizationId: "ws_a", _count: { _all: 1 } }]
      : [{ eventKind: "ai_invocation", _sum: { costCents: 7, inputTokens: 1, outputTokens: 1, cachedReadTokens: 0 }, _count: { _all: 1 } }],
  );
});

const periods = () => upsert.mock.calls.map((c) => c[0].where.organizationId_periodMonth.periodMonth);

describe("rebuildUsageSummary months", () => {
  it("bounds the month on both ends", async () => {
    await rebuildUsageSummary(new Date("2026-12-08T00:20:00Z"));
    const where = groupBy.mock.calls[0][0].where;
    expect(where.createdAt.gte.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(where.createdAt.lt.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(periods()).toEqual(["2026-12"]);
  });

  it("closes out the previous month on the 1st", async () => {
    const r = await rebuildUsageSummary(new Date("2027-01-01T00:20:00Z"));
    expect(periods()).toEqual(["2027-01", "2026-12"]);
    expect(r.periodMonth).toBe("2027-01");
    expect(r.rowsUpserted).toBe(2);
  });
});
