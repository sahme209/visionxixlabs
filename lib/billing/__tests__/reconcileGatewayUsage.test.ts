import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("ai", () => ({ gateway: { getGenerationInfo: vi.fn() } }));

import {
  GATEWAY_LOOKUP_TIMEOUT_MS,
  GATEWAY_RECONCILE_BUDGET_MS,
  reconcilePendingGatewayUsage,
  type GatewayGenerationUsage,
  type GatewayUsageRepository,
  type GatewayUsageTransaction,
} from "../reconcileGatewayUsage";

const generation: GatewayGenerationUsage = {
  id: "gen_1",
  totalCost: 0.012,
  model: "openai/gpt-5.4",
  providerName: "openai",
  promptTokens: 125,
  completionTokens: 25,
  cachedTokens: 10,
};

function transactionalRepository(repository: GatewayUsageTransaction): GatewayUsageRepository {
  return {
    ...repository,
    $transaction: vi.fn(async (operation) => operation(repository)),
  };
}

describe("reconcilePendingGatewayUsage", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("settles authoritative Gateway cost once with platform margin", async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const repository = transactionalRepository({
      usageEvent: {
        findMany: vi.fn().mockResolvedValue([{ id: "usage_1", externalUsageId: "gen_1" }]),
        updateMany,
      },
    });

    const result = await reconcilePendingGatewayUsage(repository, vi.fn().mockResolvedValue(generation));

    expect(result).toEqual({ inspected: 1, settled: 1, deferred: 0, failed: 0 });
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "usage_1", billingStatus: "pending" },
      data: expect.objectContaining({ costCents: 2, billedCents: 3, billingStatus: "settled" }),
    }));
  });

  it("leaves a generation pending while Gateway ingestion catches up", async () => {
    const repository = transactionalRepository({
      usageEvent: {
        findMany: vi.fn().mockResolvedValue([{ id: "usage_1", externalUsageId: "gen_1" }]),
        updateMany: vi.fn(),
      },
    });
    const unavailable = Object.assign(new Error("not found"), { statusCode: 404 });

    const result = await reconcilePendingGatewayUsage(repository, vi.fn().mockRejectedValue(unavailable));

    expect(result).toEqual({ inspected: 1, settled: 0, deferred: 1, failed: 0 });
    expect(repository.usageEvent.updateMany).not.toHaveBeenCalled();
  });

  it.each(["gen_other", ""])("rejects a receipt with a different generation identity (%s) before any settlement", async (id) => {
    const repository = transactionalRepository({
      usageEvent: {
        findMany: vi.fn().mockResolvedValue([{ id: "usage_1", externalUsageId: "gen_1" }]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      aIUsageReservation: { findUnique: vi.fn(), updateMany: vi.fn() },
    });
    const result = await reconcilePendingGatewayUsage(repository, vi.fn().mockResolvedValue({ ...generation, id }));
    expect(result).toEqual({ inspected: 1, settled: 0, deferred: 0, failed: 1 });
    expect(repository.$transaction).not.toHaveBeenCalled();
    expect(repository.usageEvent.updateMany).not.toHaveBeenCalled();
    expect(repository.aIUsageReservation?.updateMany).not.toHaveBeenCalled();
  });

  it("does not count a concurrent or repeated settlement twice", async () => {
    const repository = transactionalRepository({
      usageEvent: {
        findMany: vi.fn().mockResolvedValue([{ id: "usage_1", externalUsageId: "gen_1" }]),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    });

    const result = await reconcilePendingGatewayUsage(repository, vi.fn().mockResolvedValue(generation));

    expect(result).toEqual({ inspected: 1, settled: 0, deferred: 0, failed: 0 });
  });

  it("caps the customer debit and settles the matching reservation", async () => {
    const usageUpdate = vi.fn().mockResolvedValue({ count: 1 });
    const reservationUpdate = vi.fn().mockResolvedValue({ count: 1 });
    const repository = transactionalRepository({
      usageEvent: { findMany: vi.fn().mockResolvedValue([{ id: "usage_1", externalUsageId: "gen_1" }]), updateMany: usageUpdate },
      aIUsageReservation: {
        findUnique: vi.fn().mockResolvedValue({ id: "hold-1", organizationId: "org-1", reservedCents: 1 }),
        updateMany: reservationUpdate,
      },
    });
    await reconcilePendingGatewayUsage(repository, vi.fn().mockResolvedValue(generation));
    expect(usageUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ billedCents: 1 }) }));
    expect(reservationUpdate).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: { in: ["pending_settlement", "reserved"] }, usageEventId: "usage_1" }),
      data: expect.objectContaining({ status: "settled", settledCents: 1 }),
    }));
  });

  it("keeps usage pending when its linked reservation cannot settle", async () => {
    const usageUpdate = vi.fn().mockResolvedValue({ count: 1 });
    const reservationUpdate = vi.fn().mockResolvedValue({ count: 0 });
    const transaction = vi.fn(async (operation) => operation({
      usageEvent: { findMany: vi.fn(), updateMany: usageUpdate },
      aIUsageReservation: {
        findUnique: vi.fn().mockResolvedValue({ id: "hold-1", organizationId: "org-1", reservedCents: 100 }),
        updateMany: reservationUpdate,
      },
    }));
    const repository: GatewayUsageRepository = {
      usageEvent: {
        findMany: vi.fn().mockResolvedValue([{ id: "usage_1", externalUsageId: "gen_1" }]),
        updateMany: usageUpdate,
      },
      aIUsageReservation: {
        findUnique: vi.fn().mockResolvedValue({ id: "hold-1", organizationId: "org-1", reservedCents: 100 }),
        updateMany: reservationUpdate,
      },
      $transaction: transaction,
    };

    await expect(reconcilePendingGatewayUsage(repository, vi.fn().mockResolvedValue(generation))).resolves.toEqual({ inspected: 1, settled: 0, deferred: 0, failed: 1 });
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(usageUpdate).not.toHaveBeenCalled();
  });

  it("reads the newest pending usage as well as the oldest, so stuck old events cannot starve new ones", async () => {
    const findMany = vi.fn(async (args: { orderBy: { createdAt: string } }) => args.orderBy.createdAt === "asc"
      ? [{ id: "old_1", externalUsageId: "gen_old" }, { id: "both", externalUsageId: "gen_both" }]
      : [{ id: "new_1", externalUsageId: "gen_new" }, { id: "both", externalUsageId: "gen_both" }]);
    const repository = transactionalRepository({ usageEvent: { findMany, updateMany: vi.fn().mockResolvedValue({ count: 1 }) } });
    const lookup = vi.fn(async (id: string) => ({ ...generation, id }));
    const result = await reconcilePendingGatewayUsage(repository, lookup, 4);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ orderBy: { createdAt: "asc" }, take: 2 }));
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ orderBy: { createdAt: "desc" }, take: 2 }));
    // The event in both halves is looked up once.
    expect(result).toEqual({ inspected: 3, settled: 3, deferred: 0, failed: 0 });
    expect(lookup.mock.calls.map(([id]) => id)).toEqual(["gen_old", "gen_both", "gen_new"]);
  });

  it("leaves an event pending when the provider lookup hangs, and moves on", async () => {
    vi.useFakeTimers();
    try {
      const findMany = vi.fn(async (args: { orderBy: { createdAt: string } }) => args.orderBy.createdAt === "asc"
        ? [{ id: "usage_1", externalUsageId: "gen_1" }, { id: "usage_2", externalUsageId: "gen_2" }] : []);
      const repository = transactionalRepository({ usageEvent: { findMany, updateMany: vi.fn().mockResolvedValue({ count: 1 }) } });
      const lookup = vi.fn((id: string) => id === "gen_1" ? new Promise<GatewayGenerationUsage>(() => {}) : Promise.resolve({ ...generation, id }));
      const run = reconcilePendingGatewayUsage(repository, lookup);
      await vi.advanceTimersByTimeAsync(GATEWAY_LOOKUP_TIMEOUT_MS + 1);
      await expect(run).resolves.toEqual({ inspected: 2, settled: 1, deferred: 1, failed: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops starting lookups once the time budget is spent", async () => {
    let t = 0;
    const findMany = vi.fn(async (args: { orderBy: { createdAt: string } }) => args.orderBy.createdAt === "asc"
      ? [{ id: "usage_1", externalUsageId: "gen_1" }, { id: "usage_2", externalUsageId: "gen_2" }] : []);
    const repository = transactionalRepository({ usageEvent: { findMany, updateMany: vi.fn().mockResolvedValue({ count: 1 }) } });
    const lookup = vi.fn(async (id: string) => { t += GATEWAY_RECONCILE_BUDGET_MS + 1; return { ...generation, id }; });
    await expect(reconcilePendingGatewayUsage(repository, lookup, 100, () => t)).resolves.toEqual({ inspected: 2, settled: 1, deferred: 1, failed: 0 });
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});
