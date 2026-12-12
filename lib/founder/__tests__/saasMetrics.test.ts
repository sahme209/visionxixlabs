import { describe, expect, it } from "vitest";
import { saasMetrics } from "../saasMetrics";
import type { Payment } from "../monthlyMoney";

const now = new Date("2026-12-05T00:00:00Z");
const pay = (org: string | null, at: string, cents: number, refundedCents = 0): Payment => ({ source: "credits", at: `${at}-10T00:00:00Z`, cents, refundedCents, refundedAt: null, org });
const value = (m: ReturnType<typeof saasMetrics>, k: string) => m.metrics.find((x) => x.key === k)!;

describe("saasMetrics", () => {
  const m = saasMetrics([
    pay("e", "2026-08", 3_000),
    pay("a", "2026-10", 10_000), pay("b", "2026-10", 8_000), pay("c", "2026-10", 4_000),
    pay("a", "2026-11", 15_000), pay("b", "2026-11", 5_000), pay("d", "2026-11", 2_000), pay("e", "2026-11", 3_000),
    pay("f", "2026-11", 9_000, 9_000), pay(null, "2026-11", 50_000), pay("a", "2026-12", 99_000),
  ], now);

  it("works on the last full month and averages rates over the three before it", () => {
    expect(m.month).toBe("2026-11");
    expect(m.rateMonths).toEqual(["2026-09", "2026-10", "2026-11"]);
  });

  it("counts monthly revenue, run rate, paying workspaces and revenue per workspace, leaving out supporters, refunds and the running month", () => {
    expect(value(m, "mrr")).toMatchObject({ value: 25_000, previous: 22_000 });
    expect(value(m, "runRate")).toMatchObject({ value: 300_000 });
    expect(value(m, "payingWorkspaces")).toMatchObject({ value: 4, previous: 3 });
    expect(value(m, "arpa")).toMatchObject({ value: 6_250, previous: 7_333 });
  });

  it("works out churn, retention, quick ratio and lifetime value", () => {
    expect(value(m, "customerChurn").value).toBe(0.5);
    expect(value(m, "revenueChurn").value).toBe(0.4);
    expect(value(m, "nrr").value).toBe(0.8);
    expect(value(m, "grr").value).toBe(0.6);
    expect(value(m, "quickRatio").value).toBe(3.2);
    expect(value(m, "ltv").value).toBe(12_500);
  });

  it("says why a number is missing instead of showing zero", () => {
    const empty = saasMetrics([], now);
    for (const k of ["arpa", "customerChurn", "nrr", "quickRatio", "ltv"]) expect(value(empty, k)).toMatchObject({ value: null, missing: expect.any(String) });
    const noLoss = saasMetrics([pay("a", "2026-10", 1_000), pay("a", "2026-11", 2_000)], now);
    expect(value(noLoss, "quickRatio").missing).toMatch(/Nothing was lost/);
    expect(value(noLoss, "ltv").missing).toMatch(/No paying workspace stopped paying/);
    expect(value(noLoss, "customerChurn").value).toBe(0);
  });
});
