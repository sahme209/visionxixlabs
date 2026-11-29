import { describe, expect, it, vi } from "vitest";
import { readCurrentAIAllowance } from "../currentAIAllowance";
import { reserveAICredits } from "../aiCreditReservation";
const now = new Date("2026-10-16T12:00:00Z");
function fixture() {
  const tx = {
    tenantBillingPlan: { findUnique: vi.fn(async () => ({ tier: "growth", status: "active" })) },
    addOnPurchase: { findMany: vi.fn(async () => []) },
    usageEvent: { aggregate: vi.fn(async () => ({ _sum: { billedCents: 300 } })) },
    aIUsageReservation: { aggregate: vi.fn(async () => ({ _sum: { reservedCents: 700 } })), findUnique: vi.fn(async () => null), updateMany: vi.fn(async () => ({ count: 0 })), create: vi.fn(async () => ({ id: "synthetic" })) },
  };
  const repo = { $transaction: vi.fn(async (fn: (value: typeof tx) => unknown) => fn(tx)) };
  return { tx, repo };
}
describe("read-only current AI allowance authority", () => {
  it("matches reservation purchase, usage and hold query semantics without any mutation", async () => {
    const read = fixture(), reserve = fixture();
    expect(await readCurrentAIAllowance(read.repo as never, "tenant", now)).toMatchObject({ available: true, poolCents: 20000, usedCents: 300, heldCents: 700, includedRemainingCents: 19000, overagePolicy: "hard_stop" });
    const result = await reserveAICredits(reserve.repo as unknown as Parameters<typeof reserveAICredits>[0], {
      organizationId: "tenant", idempotencyKey: "fixture_request_12345", reservedCents: 19001,
    }, now);
    expect(result).toEqual({ok: false, error: "ai_credit_pool_exhausted"});
    expect(read.tx.tenantBillingPlan.findUnique.mock.calls).toEqual(reserve.tx.tenantBillingPlan.findUnique.mock.calls);
    expect(read.tx.addOnPurchase.findMany.mock.calls).toEqual(reserve.tx.addOnPurchase.findMany.mock.calls);
    expect(read.tx.usageEvent.aggregate.mock.calls).toEqual(reserve.tx.usageEvent.aggregate.mock.calls);
    expect(read.tx.aIUsageReservation.aggregate.mock.calls).toEqual(reserve.tx.aIUsageReservation.aggregate.mock.calls);
    expect(read.tx.aIUsageReservation.aggregate).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "tenant", OR: [
      { status: "reserved", usageEventId: null, expiresAt: { gt: now } },
      { status: "reserved", usageEventId: { not: null } }, { status: "pending_settlement" },
      { status: "reserved", pipelineCall: { isNot: null } }, { status: "dispatch_unknown" },
    ] } }));
    expect(read.tx.aIUsageReservation.updateMany).not.toHaveBeenCalled();
    expect(read.tx.aIUsageReservation.create).not.toHaveBeenCalled();
    expect(read.repo.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "RepeatableRead" });
  });
  it.each([undefined, -1, Number.NaN, 1.5, Number.MAX_SAFE_INTEGER + 1])("withholds missing/invalid financial aggregate %s", async (value) => {
    const { tx, repo } = fixture();
    tx.aIUsageReservation.aggregate.mockResolvedValue({ _sum: { reservedCents: value } } as never);
    expect(await readCurrentAIAllowance(repo as never, "tenant", now)).toEqual({ available: false });
  });
  it("withholds malformed purchase financial evidence", async () => {
    const { tx, repo } = fixture();
    tx.addOnPurchase.findMany.mockResolvedValue([{ status: "paid", validFor: "permanent", deliveredAICreditsCents: 100 }] as never);
    expect(await readCurrentAIAllowance(repo as never, "tenant", now)).toEqual({ available: false });
  });
  it.each(["", "unknown", null])("withholds malformed account status %s without repairing it", async status => {
    const { tx, repo } = fixture();
    tx.tenantBillingPlan.findUnique.mockResolvedValue({ tier: "growth", status } as never);
    expect(await readCurrentAIAllowance(repo as never, "tenant", now)).toEqual({ available: false });
    expect(tx.aIUsageReservation.updateMany).not.toHaveBeenCalled();
  });
  it("recognizes genuine empty aggregates rather than treating them as unavailable", async () => {
    const { tx, repo } = fixture();
    tx.tenantBillingPlan.findUnique.mockResolvedValue(null as never);
    tx.usageEvent.aggregate.mockResolvedValue({ _sum: { billedCents: null } } as never);
    tx.aIUsageReservation.aggregate.mockResolvedValue({ _sum: { reservedCents: null } } as never);
    expect(await readCurrentAIAllowance(repo as never, "tenant", now)).toMatchObject({ available: true, poolCents: 2500, includedRemainingCents: 2500, overagePolicy: "hard_stop" });
  });
  it("does not refill prepaid credits spent in earlier months, for both the read and admission", async () => {
    const bought = { status: "paid", validFor: "permanent", periodMonth: "2026-08", deliveredAICreditsCents: 4000, reversedAICreditsCents: 0, deliveredSeats: 0, deliveredConnectors: 0, appliedAt: new Date("2026-08-10T00:00:00Z"), createdAt: new Date("2026-08-10T00:00:00Z"), refundedAt: null };
    const read = fixture(), reserve = fixture();
    for (const f of [read, reserve]) {
      f.tx.addOnPurchase.findMany.mockImplementation((async (args: { where: { validFor?: string } }) => (args.where.validFor === "current_month" ? [] : [bought])) as never);
      Object.assign(f.tx, { $queryRaw: vi.fn(async () => [{ month: "2026-09", billed: BigInt(22500) }]) });
    }
    const allowance = await readCurrentAIAllowance(read.repo as never, "tenant", now);
    expect(allowance).toMatchObject({ available: true, addOnCents: 1500, poolCents: 21500, includedRemainingCents: 21500 - 300 - 700 });
    expect(await reserveAICredits(reserve.repo as never, { organizationId: "tenant", idempotencyKey: "fixture_request_99999", reservedCents: 21500 - 1000 + 1 }, now)).toEqual({ ok: false, error: "ai_credit_pool_exhausted" });
  });
});
