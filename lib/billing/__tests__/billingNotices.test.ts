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
    const two = [0, 1].map((i) => ({ ...one[0], sentAt: new Date(NOW.getTime() - (4 + i * 3) * D) }));
    const [last] = planBillingNotices([p], two, NOW);
    expect(last.subject).toMatch(/^Last reminder/);
    expect(last.body).toContain("last automatic reminder");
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
  it("links each email to the page that can act on it", () => {
    const [trial, failed, cancel] = planBillingNotices([
      plan({ organizationId: "a", status: "trialing", trialEndsAt: new Date(NOW.getTime() + D) }),
      plan({ organizationId: "b", status: "past_due" }),
      plan({ organizationId: "c", cancelAtPeriodEnd: true, currentPeriodEndsAt: new Date(NOW.getTime() + 9 * D) }),
    ], [], NOW);
    expect(trial.body).toContain("https://visionxixlabs.com/control/plans");
    expect(failed.body).toContain("https://visionxixlabs.com/control/usage-billing?tab=invoices");
    expect(cancel.body).toContain("https://visionxixlabs.com/control/usage-billing?tab=invoices");
    expect(failed.body).not.toContain("/control/plans");
  });
  it("confirms once when a failed payment recovers", () => {
    const failed: SentNotice = { organizationId: "org1", kind: "payment_failed", key: "past_due:2026-12-20", sentAt: new Date(NOW.getTime() - 5 * D) };
    const [n] = planBillingNotices([plan({ status: "active" })], [failed], NOW);
    expect(n).toMatchObject({ kind: "payment_recovered", key: "recovered:past_due:2026-12-20", subject: "Your V19 payment went through" });
    expect(forbiddenClaims(n.body)).toEqual([]);
    const done: SentNotice = { organizationId: "org1", kind: "payment_recovered", key: n.key, sentAt: NOW };
    expect(planBillingNotices([plan({ status: "active" })], [failed, done], NOW)).toEqual([]);
  });
  it("only confirms recovery for an active plan with a recent failed-payment email", () => {
    const failed: SentNotice = { organizationId: "org1", kind: "payment_failed", key: "past_due:2026-12-20", sentAt: new Date(NOW.getTime() - 5 * D) };
    expect(planBillingNotices([plan({ status: "active" })], [], NOW)).toEqual([]);
    expect(planBillingNotices([plan({ status: "canceled" })], [failed], NOW)).toEqual([]);
    expect(planBillingNotices([plan({ status: "trialing" })], [failed], NOW)).toEqual([]);
    expect(planBillingNotices([plan({ status: "active" })], [{ ...failed, sentAt: new Date(NOW.getTime() - 40 * D) }], NOW)).toEqual([]);
    expect(planBillingNotices([plan({ status: "active", organizationId: "other" })], [failed], NOW)).toEqual([]);
  });
  it("confirms the latest failed period when there were several", () => {
    const older: SentNotice = { organizationId: "org1", kind: "payment_failed", key: "past_due:2026-11-20", sentAt: new Date(NOW.getTime() - 30 * D) };
    const newer: SentNotice = { ...older, key: "past_due:2026-12-20", sentAt: new Date(NOW.getTime() - 2 * D) };
    const recoveredOlder: SentNotice = { organizationId: "org1", kind: "payment_recovered", key: "recovered:past_due:2026-11-20", sentAt: new Date(NOW.getTime() - 20 * D) };
    expect(planBillingNotices([plan({ status: "active" })], [older, recoveredOlder, newer], NOW)[0].key).toBe("recovered:past_due:2026-12-20");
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
    expect(parseSentNotice({ organizationId: "o", kind: "payment_recovered", key: "k" }, NOW)?.kind).toBe("payment_recovered");
    expect(parseSentNotice({ organizationId: "o", kind: "other", key: "k" }, NOW)).toBeNull();
    expect(parseSentNotice(null, NOW)).toBeNull();
  });
});
