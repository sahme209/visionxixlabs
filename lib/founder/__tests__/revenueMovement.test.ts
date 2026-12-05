import { describe, expect, it } from "vitest";
import { revenueMovement } from "../revenueMovement";
import type { Payment } from "../monthlyMoney";

const now = new Date("2026-12-05T00:00:00Z");
const pay = (org: string | null, at: string, cents: number, refundedCents = 0): Payment => ({ source: "credits", at: `${at}-10T00:00:00Z`, cents, refundedCents, refundedAt: null, org });

describe("revenue movement", () => {
  const payments = [
    pay("a", "2025-11", 10_000), pay("a", "2026-10", 10_000), pay("a", "2026-11", 15_000),
    pay("b", "2026-10", 8_000), pay("b", "2026-11", 5_000),
    pay("c", "2026-10", 4_000),
    pay("d", "2026-11", 2_000),
    pay("e", "2026-08", 3_000), pay("e", "2026-11", 3_000),
    pay("f", "2026-11", 9_000, 9_000),
    pay(null, "2026-11", 50_000),
  ];
  const mv = revenueMovement(payments, now);
  it("splits a month's change into new, returning, more, less and stopped", () => {
    const nov = mv.months.find((r) => r.month === "2026-11")!;
    expect(nov).toMatchObject({ newCents: 2_000, reactivatedCents: 3_000, expansionCents: 5_000, contractionCents: -3_000, churnedCents: -4_000, netChangeCents: 3_000, newWorkspaces: 1, churnedWorkspaces: 1 });
    expect(mv.months.find((r) => r.month === "2026-10")!.reactivatedCents).toBe(10_000);
    expect(mv.months).toHaveLength(12);
  });
  it("measures money kept from a year ago and concentration, without supporters or fully refunded payments", () => {
    expect(mv.yearOverYearKept).toBe(1.5);
    expect(mv.concentration).toEqual({ top1: 0.5, top5: 1, workspaces: 5 });
  });
  it("says there is no data instead of dividing by zero", () => {
    expect(revenueMovement([], now)).toMatchObject({ yearOverYearKept: null, concentration: null });
  });
});
