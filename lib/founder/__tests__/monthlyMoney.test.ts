import { describe, expect, it } from "vitest";
import { lastMonths, monthlyMoney, monthlyMoneyCsv, type Payment } from "../monthlyMoney";

const now = new Date("2026-12-15T12:00:00Z");
const pay = (at: string, cents: number, org: string | null, extra: Partial<Payment> = {}): Payment => ({ source: "credits", at, cents, refundedCents: 0, refundedAt: null, org, ...extra });

describe("lastMonths", () => {
  it("lists calendar months oldest first, across a year boundary", () => {
    expect(lastMonths(now, 3)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(lastMonths(new Date("2027-01-02T00:00:00Z"), 2)).toEqual(["2026-12", "2027-01"]);
  });
});

describe("monthlyMoney", () => {
  const payments: Payment[] = [
    pay("2025-06-10T00:00:00Z", 5_000, "org_old"),
    pay("2026-10-03T00:00:00Z", 10_000, "org_a"),
    pay("2026-11-03T00:00:00Z", 20_000, "org_a", { refundedCents: 5_000, refundedAt: "2026-12-01T00:00:00Z" }),
    pay("2026-11-09T00:00:00Z", 3_000, "org_old", { source: "usage" }),
    pay("2026-11-20T00:00:00Z", 2_500, null, { source: "supporters", refundedCents: 99_999 }),
    pay("2026-12-02T00:00:00Z", 7_000, "org_b"),
    pay("not a date", 1_000, "org_x"),
  ];
  const m = monthlyMoney(payments, now, 3);
  const [oct, nov, dec] = m.months;

  it("adds up each month by source and counts paying and first-time workspaces", () => {
    expect(oct).toMatchObject({ month: "2026-10", label: "Oct 2026", grossCents: 10_000, netCents: 10_000, payingWorkspaces: 1, firstTimePayers: 1 });
    expect(nov.bySource).toEqual({ credits: 20_000, usage: 3_000, supporters: 2_500 });
    expect(nov).toMatchObject({ payingWorkspaces: 2, firstTimePayers: 0, payments: 3 });
    expect(dec).toMatchObject({ grossCents: 7_000, firstTimePayers: 1 });
  });

  it("counts refunds in the month they happened, capped at what was paid", () => {
    expect(nov.refundedCents).toBe(2_500);
    expect(dec.refundedCents).toBe(5_000);
    expect(dec.netCents).toBe(2_000);
  });

  it("totals the months shown and compares the last two full months", () => {
    expect(m.total).toEqual({ grossCents: 42_500, refundedCents: 7_500, netCents: 35_000, firstTimePayers: 2 });
    expect(m.lastFullMonthChangePct).toBe(130);
    expect(monthlyMoney([], now, 3).lastFullMonthChangePct).toBeNull();
  });

  it("builds a CSV with dollars and marks the month in progress", () => {
    const csv = monthlyMoneyCsv(m, now).split("\r\n");
    expect(csv[0]).toBe("Month,AI credits and add-ons (USD),Usage billing (USD),Founding supporters (USD),Gross (USD),Refunded (USD),Net (USD),Payments,Paying workspaces,First-time paying workspaces,Note");
    expect(csv[2]).toBe("2026-11,200.00,30.00,25.00,255.00,25.00,230.00,3,2,0,");
    expect(csv[3]).toBe("2026-12,70.00,0.00,0.00,70.00,50.00,20.00,1,1,1,Month in progress");
  });
});
