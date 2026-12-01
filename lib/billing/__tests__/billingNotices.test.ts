import { describe, expect, it } from "vitest";
import { parseSentNotice, planBillingNotices, type BillingPlanRow, type SentNotice } from "../billingNotices";
import { forbiddenClaims } from "@/lib/supportAgent/kernel";

const NOW = new Date("2026-12-01T15:00:00Z");
const D = 86_400_000;
const plan = (over: Partial<BillingPlanRow> = {}): BillingPlanRow => ({ organizationId: "org1", tier: "trial", status: "active", trialEndsAt: null, currentPeriodEndsAt: null, cancelAtPeriodEnd: false, ...over });

describe("planBillingNotices", () => {
  it("warns once when a trial ends within 3 days", () => {
    const p = plan({ status: "trialing", trialEndsAt: new Date(NOW.getTime() + 2 * D) });
    const [n] = planBillingNotices([p], [], NOW);
    expect(n).toMatchObject({ kind: "trial_ending", key: "trial:2026-12-03" });
    expect(n.body).toContain("December 3, 2026");
    const sent: SentNotice = { organizationId: "org1", kind: "trial_ending", key: n.key, sentAt: NOW };
    expect(planBillingNotices([p], [sent], NOW)).toEqual([]);
  });
  it("stays quiet for trials ending later or already ended", () => {
    expect(planBillingNotices([plan({ status: "trialing", trialEndsAt: new Date(NOW.getTime() + 5 * D) })], [], NOW)).toEqual([]);
    expect(planBillingNotices([plan({ status: "trialing", trialEndsAt: new Date(NOW.getTime() - D) })], [], NOW)).toEqual([]);
  });
  it("sends up to three payment reminders, three days apart", () => {
    const p = plan({ status: "past_due", currentPeriodEndsAt: new Date("2026-12-20T00:00:00Z") });
    const key = "past_due:2026-12-20";
    expect(planBillingNotices([p], [], NOW)[0]).toMatchObject({ kind: "payment_failed", key, subject: "Your V19 payment didn't go through" });
    const one = [{ organizationId: "org1", kind: "payment_failed" as const, key, sentAt: new Date(NOW.getTime() - D) }];
    expect(planBillingNotices([p], one, NOW)).toEqual([]);
    const oneOld = [{ ...one[0], sentAt: new Date(NOW.getTime() - 3 * D) }];
    expect(planBillingNotices([p], oneOld, NOW)[0].subject).toMatch(/^Reminder/);
    const three = [0, 1, 2].map((i) => ({ ...one[0], sentAt: new Date(NOW.getTime() - (10 + i * 3) * D) }));
    expect(planBillingNotices([p], three, NOW)).toEqual([]);
  });
  it("confirms a scheduled cancellation once and keeps access through the period", () => {
    const p = plan({ tier: "starter", cancelAtPeriodEnd: true, currentPeriodEndsAt: new Date("2026-12-15T00:00:00Z") });
    const [n] = planBillingNotices([p], [], NOW);
    expect(n).toMatchObject({ kind: "cancellation_scheduled", key: "cancel:2026-12-15" });
    expect(n.body).toContain("You keep full access until then");
    expect(planBillingNotices([{ ...p, status: "canceled" }], [], NOW)).toEqual([]);
  });
  it("never makes a forbidden claim", () => {
    const all = planBillingNotices([
      plan({ organizationId: "a", status: "trialing", trialEndsAt: new Date(NOW.getTime() + D) }),
      plan({ organizationId: "b", status: "past_due" }),
      plan({ organizationId: "c", cancelAtPeriodEnd: true, currentPeriodEndsAt: new Date(NOW.getTime() + 9 * D) }),
    ], [], NOW);
    expect(all).toHaveLength(3);
    for (const n of all) expect(forbiddenClaims(n.body)).toEqual([]);
  });
  it("parses only well-formed audit metadata", () => {
    expect(parseSentNotice({ organizationId: "o", kind: "trial_ending", key: "k" }, NOW)).toEqual({ organizationId: "o", kind: "trial_ending", key: "k", sentAt: NOW });
    expect(parseSentNotice({ organizationId: "o", kind: "other", key: "k" }, NOW)).toBeNull();
    expect(parseSentNotice(null, NOW)).toBeNull();
  });
});
