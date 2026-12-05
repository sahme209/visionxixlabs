import { describe, expect, it } from "vitest";
import { cohortRetention } from "../cohorts";
import type { Payment } from "../monthlyMoney";

const pay = (org: string | null, at: string, cents: number, refundedCents = 0): Payment => ({ source: "credits", at, cents, refundedCents, refundedAt: null, org });
const now = new Date("2026-06-15T00:00:00Z");

describe("cohortRetention", () => {
  it("groups workspaces by first paid month and tracks money and paying share", () => {
    const r = cohortRetention([
      pay("a", "2026-03-02", 10000), pay("a", "2026-04-02", 12000), pay("a", "2026-05-02", 12000), pay("a", "2026-06-02", 6000),
      pay("b", "2026-03-10", 10000), pay("b", "2026-04-10", 4000),
      pay("c", "2026-05-01", 5000),
      pay(null, "2026-03-01", 99999),
    ], now, 4);
    expect(r.currentMonth).toBe("2026-06");
    expect(r.cohorts.map((c) => c.month)).toEqual(["2026-03", "2026-05"]);
    const mar = r.cohorts[0];
    expect(mar).toMatchObject({ workspaces: 2, startCents: 20000 });
    expect(mar.money).toEqual([1, 0.8, 0.6, 0.3]);
    expect(mar.paying).toEqual([1, 1, 0.5, 0.5]);
    const may = r.cohorts[1];
    expect(may.money).toEqual([1, 0, null, null]);
    // Month 1 average uses only cohorts whose month 1 is over: March only (May's month 1 is June, running).
    expect(r.averageMoney[1]).toBe(0.8);
    expect(r.averagePaying[0]).toBe(1);
    expect(r.averageMoney[3]).toBeNull();
  });

  it("leaves out workspaces that first paid before the window and fully refunded payments", () => {
    const r = cohortRetention([pay("old", "2025-01-01", 100), pay("old", "2026-06-01", 100), pay("x", "2026-06-01", 500, 500)], now, 4);
    expect(r.cohorts).toEqual([]);
    expect(r.averageMoney.every((v) => v === null)).toBe(true);
  });
});
