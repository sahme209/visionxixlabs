import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("ai", () => ({ gateway: {} }));
vi.mock("@/lib/workforce/pipelines/codingRunReservation", () => ({ lockCodingFinancial: vi.fn(async () => null), settleCodingLedger: vi.fn(), codingBudgetUnavailable: vi.fn() }));

import { BYOK, BYOK_ALLOWANCE_TEXT, byokAllowanceMonthStart, byokFeeAfterAllowance } from "@/lib/ai/workspaceByokPolicy";
import { settleGatewayGenerationInTransaction } from "../reconcileGatewayUsage";

describe("own-key free monthly allowance", () => {
  it("covers the first $50 of list price each month, then charges 10%", () => {
    expect(BYOK.freeListCentsPerMonth).toBe(5_000);
    expect(byokFeeAfterAllowance(300, 0)).toEqual({ feeCents: 0, freeListCents: 300 });
    // 30¢ left in the allowance: the other $1.70 pays 17¢.
    expect(byokFeeAfterAllowance(200, 4_970)).toEqual({ feeCents: 17, freeListCents: 30 });
    expect(byokFeeAfterAllowance(200, 5_000)).toEqual({ feeCents: 20, freeListCents: 0 });
    expect(byokFeeAfterAllowance(200, 9_000)).toEqual({ feeCents: 20, freeListCents: 0 });
    expect(() => byokFeeAfterAllowance(200, -1)).toThrow();
    expect(byokAllowanceMonthStart(new Date("2026-12-31T23:59:00Z")).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(BYOK_ALLOWANCE_TEXT).toContain("$50");
  });

  function tx(usedFreeListCents: number, reservedCents = 100) {
    const queries: string[] = [];
    const t = {
      $queryRawUnsafe: vi.fn(async (sql: string) => { queries.push(sql); return sql.includes("SUM(") ? [{ used: BigInt(usedFreeListCents) }] : [{ locked: 1 }]; }),
      aIUsageReservation: {
        findUnique: vi.fn(async () => ({ id: "hold", organizationId: "org", reservedCents })),
        updateMany: vi.fn(async (_args: any) => ({ count: 1 })),
      },
      usageEvent: { updateMany: vi.fn(async (_args: any) => ({ count: 1 })), findMany: vi.fn() },
    };
    return { t, queries };
  }
  const generation = (listUsd: number) => ({ id: "msg_1", totalCost: 0, model: "anthropic/claude-sonnet-5.5", providerName: "anthropic", promptTokens: 10, completionTokens: 5, cachedTokens: 0, isByok: true, upstreamInferenceCost: listUsd });
  const event = { id: "usage", externalUsageId: "msg_1", metadata: { costSource: "anthropic_byok_direct" } };

  it("settles an own-key call inside the allowance at no fee and records what it covered", async () => {
    const { t, queries } = tx(0);
    await settleGatewayGenerationInTransaction(t as never, event, generation(0.5));
    expect(queries[0]).toContain("pg_advisory_xact_lock");
    expect(t.aIUsageReservation.updateMany.mock.calls[0]![0].data).toMatchObject({ status: "settled", settledCents: 0 });
    expect(t.usageEvent.updateMany.mock.calls[0]![0].data).toMatchObject({ billedCents: 0, metadata: { costSource: "anthropic_byok_direct", byokFreeListCents: 50 } });
  });

  it("charges the fee on the part past the allowance, never more than the hold", async () => {
    const { t } = tx(4_990);
    await settleGatewayGenerationInTransaction(t as never, event, generation(2));
    expect(t.usageEvent.updateMany.mock.calls[0]![0].data).toMatchObject({ billedCents: 19, metadata: { byokFreeListCents: 10 } });
    const capped = tx(5_000, 5);
    await settleGatewayGenerationInTransaction(capped.t as never, event, generation(2));
    expect(capped.t.usageEvent.updateMany.mock.calls[0]![0].data.billedCents).toBe(5);
    expect(capped.t.usageEvent.updateMany.mock.calls[0]![0].data.metadata).toBeUndefined();
  });

  it("bills a call that fell back to V19's credentials normally, without touching the allowance", async () => {
    const { t, queries } = tx(0);
    await settleGatewayGenerationInTransaction(t as never, event, { ...generation(2), isByok: false, totalCost: 0.1 });
    expect(queries).toEqual([]);
    expect(t.usageEvent.updateMany.mock.calls[0]![0].data.billedCents).toBeGreaterThanOrEqual(10);
  });
});
