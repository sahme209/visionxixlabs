import { describe, expect, it } from "vitest";
import { billingFollowUps, describeWhen, noticesByWorkspace, stripeLink } from "../billingFollowUps";

const now = new Date("2026-12-01T12:00:00.000Z");
const at = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString();

describe("billing follow-ups", () => {
  it("puts overdue invoices first, oldest due on top, then failed cards, then trials and cancellations by date", () => {
    const rows = billingFollowUps([
      { kind: "cancelling", organizationId: "org_c", at: at(10) },
      { kind: "trial_ending", organizationId: "org_t", at: at(3) },
      { kind: "overdue_invoice", organizationId: "org_new", amountCents: 100, at: at(-2), stripeInvoiceId: "in_new" },
      { kind: "failed_payment", organizationId: "org_f", at: null, stripeCustomerId: "cus_f" },
      { kind: "overdue_invoice", organizationId: "org_old", amountCents: 100, at: at(-20), stripeInvoiceId: "in_old" },
      { kind: "cancelling", organizationId: "org_c2", at: at(1) },
    ], now, false);
    expect(rows.map((r) => r.organizationId)).toEqual(["org_old", "org_new", "org_f", "org_t", "org_c2", "org_c"]);
    expect(rows[0].days).toBe(20);
    expect(rows[0]).toMatchObject({ automatic: true, handled: expect.stringMatching(/payment link/) });
    expect(rows[2]).toMatchObject({ automatic: true, handled: expect.stringMatching(/^Stripe retries the card automatically/) });
    expect(rows[3]).toMatchObject({ automatic: false, handled: expect.stringMatching(/No automatic message/) });
    expect(rows[2].handled).toMatch(/No reminder email from V19 recorded yet/);
  });
  it("links to the invoice, else the customer, in the right Stripe mode, and refuses odd ids", () => {
    expect(stripeLink({ stripeInvoiceId: "in_1Abc", stripeCustomerId: "cus_9" }, false)).toBe("https://dashboard.stripe.com/invoices/in_1Abc");
    expect(stripeLink({ stripeCustomerId: "cus_9" }, true)).toBe("https://dashboard.stripe.com/test/customers/cus_9");
    expect(stripeLink({ stripeInvoiceId: "in_x/../../evil", stripeCustomerId: null }, false)).toBeNull();
    const [row] = billingFollowUps([{ kind: "overdue_invoice", organizationId: "o", at: at(-1), stripeInvoiceId: "in_1", testMode: false }], now, true);
    expect(row.stripeUrl).toBe("https://dashboard.stripe.com/invoices/in_1");
  });
  it("describes when in plain words, including dates Stripe never sent", () => {
    expect(describeWhen({ kind: "overdue_invoice", days: 1 })).toBe("1 day overdue");
    expect(describeWhen({ kind: "overdue_invoice", days: 0 })).toBe("Due today");
    expect(describeWhen({ kind: "trial_ending", days: 0 })).toBe("Ends today");
    expect(describeWhen({ kind: "cancelling", days: 5 })).toBe("Cancels in 5 days");
    expect(describeWhen({ kind: "cancelling", days: null })).toBe("Date not known");
    expect(describeWhen({ kind: "failed_payment", days: null })).toBe("Stripe is retrying");
  });
  it("reports V19's recorded billing emails per workspace and kind, and nothing it did not send", () => {
    const sent = noticesByWorkspace([
      { createdAt: "2026-11-25T09:00:00.000Z", metadata: { organizationId: "org_f", kind: "payment_failed", key: "past_due:none" } },
      { createdAt: "2026-11-28T09:00:00.000Z", metadata: { organizationId: "org_f", kind: "payment_failed", key: "past_due:none" } },
      { createdAt: "2026-11-30T09:00:00.000Z", metadata: { organizationId: "org_t", kind: "trial_ending" } },
      { createdAt: "2026-11-30T09:00:00.000Z", metadata: "garbled" },
      { createdAt: "2026-11-30T09:00:00.000Z", metadata: { kind: "trial_ending" } },
    ]);
    expect(sent.get("org_f:payment_failed")).toEqual(["2026-11-28T09:00:00.000Z", "2026-11-25T09:00:00.000Z"]);
    const rows = billingFollowUps([
      { kind: "failed_payment", organizationId: "org_f", at: null, noticesSent: sent.get("org_f:payment_failed") },
      { kind: "trial_ending", organizationId: "org_t", at: at(2), noticesSent: sent.get("org_t:trial_ending") },
      { kind: "cancelling", organizationId: "org_c", at: at(5), noticesSent: [] },
    ], now, false);
    expect(rows[0].handled).toBe("Stripe retries the card automatically. V19 emailed the workspace owners 2 times, last on Nov 28.");
    expect(rows[1]).toMatchObject({ automatic: true, handled: "V19 emailed the workspace owners on Nov 30 that the trial is ending." });
    expect(rows[2]).toMatchObject({ automatic: false, handled: "No automatic message about the cancellation recorded yet." });
  });
  it("keeps at most the limit", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ kind: "trial_ending" as const, organizationId: `o${i}`, at: at(i % 7) }));
    expect(billingFollowUps(many, now, false)).toHaveLength(50);
  });
});
