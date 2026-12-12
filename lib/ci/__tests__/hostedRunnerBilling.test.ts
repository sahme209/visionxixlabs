import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const reserveAICredits = vi.fn();
const releaseAICreditReservation = vi.fn();
vi.mock("@/lib/billing/aiCreditReservation", () => ({ reserveAICredits: (...a: unknown[]) => reserveAICredits(...a), releaseAICreditReservation: (...a: unknown[]) => releaseAICreditReservation(...a) }));
const tx = {
  aIUsageReservation: { findUnique: vi.fn(), updateMany: vi.fn() },
  usageEvent: { upsert: vi.fn() },
};
const prisma = {
  $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  aIUsageReservation: { updateMany: vi.fn(), findMany: vi.fn(), findUnique: vi.fn() },
};
vi.mock("@/lib/db", () => ({ prisma }));

const { balanceBilling, holdKey } = await import("../hostedRunnerBilling");
const now = new Date("2026-12-12T10:00:00Z");

beforeEach(() => { vi.clearAllMocks(); });

describe("hosted runs paid from the balance", () => {
  it("takes the hold through the same admission as AI requests, keyed by the run", async () => {
    reserveAICredits.mockResolvedValue({ ok: true, reservation: {}, reused: false });
    await expect(balanceBilling.hold("org_1", "job_abcdefghijk", 48)).resolves.toEqual({ ok: true });
    expect(reserveAICredits).toHaveBeenCalledWith(prisma, expect.objectContaining({ organizationId: "org_1", idempotencyKey: "hosted_run_job_abcdefghijk", reservedCents: 48 }));
    reserveAICredits.mockResolvedValue({ ok: false, error: "ai_credit_pool_exhausted" });
    await expect(balanceBilling.hold("org_1", "job_abcdefghijk", 48)).resolves.toEqual({ ok: false, error: "ai_credit_pool_exhausted" });
  });

  it("renews only live holds and says which runs still hold money", async () => {
    prisma.aIUsageReservation.findMany.mockResolvedValue([{ idempotencyKey: holdKey("a") }]);
    const alive = await balanceBilling.keepAlive("org_1", ["a", "b"], now);
    expect([...alive]).toEqual(["a"]);
    expect(prisma.aIUsageReservation.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { expiresAt: new Date(now.getTime() + 300_000) } }));
  });

  it("writes one usage record with the exact charge and closes the hold at that amount", async () => {
    tx.aIUsageReservation.findUnique.mockResolvedValue({ id: "h1", status: "reserved", reservedCents: 48 });
    tx.usageEvent.upsert.mockResolvedValue({ id: "u1", organizationId: "org_1", billedCents: 5 });
    await expect(balanceBilling.settle({ organizationId: "org_1", ciJobId: "job1", speed: "fast", cents: 5, seconds: 461, reason: "tests_finished", now })).resolves.toBe(true);
    expect(tx.usageEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { externalUsageId: "hosted_run:job1" }, create: expect.objectContaining({ provider: "v19_hosted_runner", model: "fast", billedCents: 5, costCents: 5, billingStatus: "settled", eventKind: "ai_invocation" }) }));
    expect(tx.aIUsageReservation.updateMany).toHaveBeenCalledWith({ where: { id: "h1", status: "reserved" }, data: expect.objectContaining({ status: "settled", settledCents: 5, usageEventId: "u1" }) });
  });

  it("charges nothing and releases the hold for a free run", async () => {
    tx.aIUsageReservation.findUnique.mockResolvedValue({ id: "h1", status: "reserved", reservedCents: 48 });
    await expect(balanceBilling.settle({ organizationId: "org_1", ciJobId: "job1", speed: "standard", cents: 0, seconds: 0, reason: "v19_machine_failed", now })).resolves.toBe(true);
    expect(tx.usageEvent.upsert).not.toHaveBeenCalled();
    expect(tx.aIUsageReservation.updateMany).toHaveBeenCalledWith({ where: { id: "h1", status: "reserved" }, data: { status: "released", releasedAt: now } });
  });

  it("refuses to settle when an earlier record of the run says a different amount", async () => {
    tx.aIUsageReservation.findUnique.mockResolvedValue(null);
    tx.usageEvent.upsert.mockResolvedValue({ id: "u1", organizationId: "org_1", billedCents: 7 });
    await expect(balanceBilling.settle({ organizationId: "org_1", ciJobId: "job1", speed: "standard", cents: 5, seconds: 400, reason: "tests_finished", now })).resolves.toBe(false);
  });
});
