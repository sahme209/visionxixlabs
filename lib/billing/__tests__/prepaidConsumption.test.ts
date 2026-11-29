import { describe, expect, it, vi } from "vitest";
import { readSpentPermanentCredits, spentPermanentCredits } from "../prepaidConsumption";

const p = (cents: number, validFor = "permanent", periodMonth = "2026-09", reversed = 0) => ({ validFor, periodMonth, status: "paid", deliveredAICreditsCents: cents, reversedAICreditsCents: reversed, appliedAt: new Date("2026-09-05T00:00:00Z"), createdAt: new Date("2026-09-05T00:00:00Z") });

describe("prepaid credit spend", () => {
  it("counts only usage above each past month's plan allowance and month-only credits", () => {
    expect(spentPermanentCredits({ baseCents: 2000, currentMonth: "2026-11", permanent: [p(4000)], monthOnly: [p(500, "current_month", "2026-10")],
      usage: [{ month: "2026-09", billedCents: 2600 }, { month: "2026-10", billedCents: 3000 }, { month: "2026-11", billedCents: 9999 }] })).toBe(600 + 500);
  });
  it("never spends more than was bought, net of refunds, and nothing without purchases", () => {
    expect(spentPermanentCredits({ baseCents: 0, currentMonth: "2026-11", permanent: [p(1000, "permanent", "2026-09", 400)], monthOnly: [], usage: [{ month: "2026-10", billedCents: 5000 }] })).toBe(600);
    expect(spentPermanentCredits({ baseCents: 0, currentMonth: "2026-11", permanent: [], monthOnly: [], usage: [{ month: "2026-10", billedCents: 5000 }] })).toBe(0);
  });
  it("reads past months only and skips the query when credits were bought this month", async () => {
    const tx = { $queryRaw: vi.fn(async () => [{ month: "2026-10", billed: BigInt(2500) }]), addOnPurchase: { findMany: vi.fn(async () => []) } };
    expect(await readSpentPermanentCredits(tx as never, "org", new Date("2026-11-20T00:00:00Z"), 2000, [p(1000)])).toBe(500);
    expect(tx.addOnPurchase.findMany).toHaveBeenCalledWith({ where: expect.objectContaining({ organizationId: "org", validFor: "current_month", periodMonth: { gte: "2026-09", lt: "2026-11" } }) });
    const fresh = { ...p(1000), appliedAt: new Date("2026-11-02T00:00:00Z") };
    tx.$queryRaw.mockClear();
    expect(await readSpentPermanentCredits(tx as never, "org", new Date("2026-11-20T00:00:00Z"), 2000, [fresh])).toBe(0);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
  it("refuses an invalid usage aggregate instead of guessing", async () => {
    const tx = { $queryRaw: vi.fn(async () => [{ month: "2026-10", billed: -5 }]), addOnPurchase: { findMany: vi.fn(async () => []) } };
    await expect(readSpentPermanentCredits(tx as never, "org", new Date("2026-11-20T00:00:00Z"), 0, [p(1000)])).rejects.toThrow("prepaid_usage_invalid");
  });
});

import { unavailablePrepaidCredits } from "../prepaidConsumption";

describe("bonus credit expiry and spend order", () => {
  const paid = { validFor: "permanent", periodMonth: "2026-09", status: "paid", deliveredAICreditsCents: 10_000, reversedAICreditsCents: 0, appliedAt: new Date("2026-09-01T00:00:00Z"), createdAt: new Date("2026-09-01T00:00:00Z"), expiresAt: null };
  const bonus = { ...paid, deliveredAICreditsCents: 1_000, expiresAt: new Date("2027-09-01T00:00:00Z") };
  it("spends bonus credit before paid credit", () => {
    expect(unavailablePrepaidCredits({ baseCents: 0, currentMonth: "2026-11", now: new Date("2026-11-15T00:00:00Z"), permanent: [paid, bonus], monthOnly: [], usage: [{ month: "2026-10", billedCents: 1_500 }] })).toBe(1_500);
  });
  it("drops unspent bonus credit once it expires, never paid credit", () => {
    expect(unavailablePrepaidCredits({ baseCents: 0, currentMonth: "2027-10", now: new Date("2027-10-02T00:00:00Z"), permanent: [paid, bonus], monthOnly: [], usage: [{ month: "2026-10", billedCents: 400 }] })).toBe(1_000);
  });
  it("keeps an unexpired bonus available this month even with no past usage", async () => {
    const tx = { $queryRaw: vi.fn(async () => []), addOnPurchase: { findMany: vi.fn(async () => []) } };
    const fresh = { ...bonus, appliedAt: new Date("2026-11-02T00:00:00Z") };
    expect(await readSpentPermanentCredits(tx as never, "org", new Date("2026-11-20T00:00:00Z"), 0, [fresh])).toBe(0);
  });
});
