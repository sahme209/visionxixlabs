import { describe, expect, it } from "vitest";
import { isWorkspaceId, parseLookupQuery, workspaceProfile, type ProfileInput } from "../workspaceLookup";

const now = new Date("2026-12-01T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

describe("parseLookupQuery", () => {
  it("accepts an id fragment, the label shown on Run the business, or an email", () => {
    expect(parseLookupQuery("abc123")).toEqual({ kind: "id", value: "abc123" });
    expect(parseLookupQuery("Workspace …abc123")).toEqual({ kind: "id", value: "abc123" });
    expect(parseLookupQuery("  Dana@Acme.com ")).toEqual({ kind: "email", value: "dana@acme.com" });
    expect(parseLookupQuery("@acme")).toBeNull();
    expect(parseLookupQuery("ab")).toBeNull();
    expect(parseLookupQuery("drop table;")).toBeNull();
    expect(parseLookupQuery(undefined)).toBeNull();
  });
  it("refuses workspace ids that are not plain tokens", () => {
    expect(isWorkspaceId("org_abc-123")).toBe(true);
    expect(isWorkspaceId("../etc")).toBe(false);
    expect(isWorkspaceId("")).toBe(false);
  });
});

const base: ProfileInput = {
  organizationId: "org_paying_abc123",
  plan: { tier: "pro", status: "past_due", trialEndsAt: null, currentPeriodEndsAt: daysAgo(-10), cancelAtPeriodEnd: false, stripeCustomerId: "cus_123" },
  members: [
    { email: "reader@acme.test", name: null, role: "read_only", joinedAt: daysAgo(40), accepted: true },
    { email: "owner@acme.test", name: "Owner", role: "owner", joinedAt: daysAgo(60), accepted: true },
  ],
  invoices: [
    { amountCents: 20_000, status: "open", dueAt: daysAgo(5), paidAt: null, stripeInvoiceId: "in_late", livemode: true },
    { amountCents: 5_000, status: "open", dueAt: daysAgo(-5), paidAt: null, stripeInvoiceId: "in_soon", livemode: true },
    { amountCents: 9_000, status: "paid", dueAt: daysAgo(40), paidAt: daysAgo(39), stripeInvoiceId: "in_paid", livemode: false },
  ],
  deployments: [], deployments30: 4, failedDeployments30: 1, aiCalls30: 12, lastActiveAt: daysAgo(1),
  openIncidents: [], negativeFeedback30: 0,
  automatic: [
    { action: "billing_notice_sent", createdAt: daysAgo(2), metadata: { organizationId: "org_paying_abc123", kind: "payment_failed", recipients: 1 } },
    { action: "something_else", createdAt: daysAgo(2), metadata: {} },
  ],
  testMode: false,
};

describe("workspaceProfile", () => {
  it("scores health, lists owners first and links invoices and the customer to Stripe", () => {
    const p = workspaceProfile(base, now);
    expect(p.health.reasons).toContain("Card payment failed");
    expect(p.members.map((m) => m.role)).toEqual(["owner", "read_only"]);
    expect(p.owedCents).toBe(25_000);
    expect(p.invoices.map((i) => i.overdue)).toEqual([true, false, false]);
    expect(p.invoices[2].stripeUrl).toBe("https://dashboard.stripe.com/test/invoices/in_paid");
    expect(p.plan?.stripeUrl).toBe("https://dashboard.stripe.com/customers/cus_123");
    expect(p.automatic).toHaveLength(1);
    expect(p.automatic[0].text).toMatch(/Emailed 1 owner/);
  });
  it("totals the last 12 months of payments and lists support conversations newest first", () => {
    const conv = (id: string, status: "resolved" | "escalated", lastAt: string) => ({ id, name: null, email: "owner@acme.test", channel: "email" as const, createdAt: lastAt, lastAt, status, topic: "Refund", escalation: null, lastActions: [], messages: [], customerMessages: 1, replies: 1, aiReworded: 0, waitingOnYou: status === "escalated", answeredAt: null, rating: null, ratingComment: null, firstReplySeconds: null, awaitingIncidentFix: false, docsGaps: [] });
    const p = workspaceProfile({ ...base,
      payments: [
        { source: "credits", at: daysAgo(10), cents: 10_000, refundedCents: 2_500 },
        { source: "usage", at: daysAgo(3), cents: 4_000, refundedCents: 0 },
        { source: "credits", at: daysAgo(400), cents: 99_000, refundedCents: 0 },
      ],
      support: [conv("old", "resolved", daysAgo(9)), conv("new", "escalated", daysAgo(1))],
    }, now);
    expect(p.paid12mCents).toBe(11_500);
    expect(p.payments.map((x) => x.what)).toEqual(["Usage billing", "AI credits and add-ons", "AI credits and add-ons"]);
    expect(p.support.map((c) => [c.id, c.status, c.waitingOnYou])).toEqual([["new", "Passed to you", true], ["old", "Answered by V19 Support", false]]);
  });
  it("handles a free workspace with no plan", () => {
    const p = workspaceProfile({ ...base, plan: null, invoices: [] }, now);
    expect(p.plan).toBeNull();
    expect(p.health.paying).toBe(false);
    expect(p.owedCents).toBe(0);
    expect(p).toMatchObject({ paid12mCents: 0, payments: [], support: [] });
  });
});
