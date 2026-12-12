import { describe, expect, it } from "vitest";
import { paymentRecovery, type PlanNow } from "../paymentRecovery";
import type { SentNotice } from "@/lib/billing/billingNotices";

const now = new Date("2026-12-12T00:00:00Z");
const n = (organizationId: string, kind: SentNotice["kind"], key: string, day: string): SentNotice => ({ organizationId, kind, key, sentAt: new Date(`${day}T00:00:00Z`) });

describe("paymentRecovery", () => {
  const notices = [
    n("a", "payment_failed", "past_due:2026-11-01", "2026-11-02"), n("a", "payment_failed", "past_due:2026-11-01", "2026-11-05"),
    n("a", "payment_recovered", "recovered:past_due:2026-11-01", "2026-11-06"),
    n("b", "payment_failed", "past_due:2026-12-01", "2026-12-02"),
    n("c", "payment_failed", "past_due:2026-10-20", "2026-10-21"),
    n("d", "payment_failed", "past_due:2026-11-20", "2026-11-21"),
    n("old", "payment_failed", "past_due:2026-07-01", "2026-07-02"),
    n("e", "trial_ending", "trial:2026-12-01", "2026-11-29"),
  ];
  const plans = new Map<string, PlanNow>([
    ["a", { status: "active", monthlyCents: 4_900 }],
    ["b", { status: "past_due", monthlyCents: 19_900 }],
    ["c", { status: "canceled", monthlyCents: 4_900 }],
    ["d", { status: "active", monthlyCents: null }],
  ]);
  const r = paymentRecovery(notices, plans, now);

  it("follows each failure of the last 90 days to paying again, still failing or lost", () => {
    expect(r.failures.map((f) => [f.organizationId, f.state, f.reminders])).toEqual([["b", "failing", 1], ["d", "recovered", 1], ["a", "recovered", 2], ["c", "lost", 1]]);
    expect(r.counts).toEqual({ recovered: 2, failing: 1, lost: 1 });
    expect(r.recoveryRate).toBe(0.667);
  });

  it("adds up the monthly plan money and leaves unpriced plans out of it", () => {
    expect(r.money).toEqual({ recovered: 4_900, failing: 19_900, lost: 4_900 });
    expect(r.unpriced).toBe(1);
  });

  it("measures days to recover only from confirmed recoveries", () => {
    expect(r.failures.find((f) => f.organizationId === "d")!.recoveredAt).toBeNull();
    expect(r.medianDaysToRecover).toBe(4);
  });

  it("says nothing is decided instead of a 0% rate", () => {
    expect(paymentRecovery([], new Map(), now)).toMatchObject({ recoveryRate: null, medianDaysToRecover: null, counts: { recovered: 0, failing: 0, lost: 0 } });
  });
});
