// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { WorkspaceProfileView } from "../WorkspaceProfileView";
import { workspaceProfile } from "@/lib/founder/workspaceLookup";
import { FEATURES, workspaceFeatures, type FeatureId, type FeatureUse } from "@/lib/founder/featureAdoption";
afterEach(cleanup);

const now = new Date();
const profileInput: Parameters<typeof workspaceProfile>[0] = {
  organizationId: "org_paying_abc123",
  plan: { tier: "pro", status: "past_due", trialEndsAt: null, currentPeriodEndsAt: null, cancelAtPeriodEnd: true, stripeCustomerId: "cus_123" },
  members: [{ email: "owner@acme.test", name: "Dana", role: "owner", joinedAt: new Date(now.getTime() - 60 * 86_400_000).toISOString(), accepted: true }],
  invoices: [{ amountCents: 20_000, status: "open", dueAt: new Date(now.getTime() - 86_400_000).toISOString(), paidAt: null, stripeInvoiceId: "in_late", livemode: true }],
  deployments: [{ repository: "acme/api", conclusion: "failure", status: "completed", at: now.toISOString() }],
  deployments30: 1, failedDeployments30: 1, aiCalls30: 3, lastActiveAt: now.toISOString(),
  openIncidents: [{ title: "Checkout errors", severity: "high", at: now.toISOString() }], negativeFeedback30: 0,
  automatic: [], testMode: false,
  payments: [{ source: "credits", at: now.toISOString(), cents: 5_000, refundedCents: 1_000 }],
  support: [{ id: "lead_1", name: null, email: "owner@acme.test", channel: "email", createdAt: now.toISOString(), lastAt: now.toISOString(), status: "escalated", topic: "Refund", escalation: "Refund outside the automatic policy", lastActions: [], messages: [], customerMessages: 1, replies: 1, aiReworded: 0, waitingOnYou: true, answeredAt: null, rating: null, ratingComment: null, firstReplySeconds: null, awaitingIncidentFix: false, docsGaps: [] }],
};
const profile = workspaceProfile(profileInput, now);

describe("WorkspaceProfileView", () => {
  it("shows the email draft for an email action, with one button that opens it", () => {
    const cancelling = workspaceProfile({ ...profileInput, plan: { ...profileInput.plan!, status: "active" }, invoices: [] }, now);
    render(createElement(WorkspaceProfileView, { p: cancelling }));
    const next = screen.getByRole("region", { name: /Ask why they are leaving/ });
    const draft = within(next).getByRole("figure", { name: "Draft email" });
    expect(draft.textContent).toContain("Hi Dana,");
    expect(draft.textContent).toContain("to owner@acme.test");
    const open = within(next).getByRole("link", { name: /Open the draft in email/ });
    expect(open.getAttribute("href")).toMatch(/^mailto:owner@acme\.test\?subject=.+&body=Hi%20Dana%2C/);
    expect(open.className).toContain("bg-white text-black");
  });
  it("shows plan, money, people, activity and automatic actions", () => {
    render(createElement(WorkspaceProfileView, { p: profile }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/Workspace …abc123/);
    const next = screen.getByRole("region", { name: "Get the failed payment fixed" });
    expect(within(next).getByRole("link", { name: "Open in Stripe" })).toBeTruthy();
    const timeline = screen.getByRole("region", { name: "Timeline" });
    expect(within(timeline).getByText("Workspace created by owner@acme.test")).toBeTruthy();
    expect(within(timeline).getByText("Deployment of acme/api failed")).toBeTruthy();
    const plan = screen.getByRole("region", { name: "Plan and money" });
    expect(within(plan).getByText(/Card payment failed · set to cancel/)).toBeTruthy();
    expect(within(plan).getByText("Overdue")).toBeTruthy();
    expect(within(plan).getByRole("link", { name: "Open customer" }).getAttribute("href")).toBe("https://dashboard.stripe.com/customers/cus_123");
    expect(within(screen.getByRole("region", { name: "People (1)" })).getByRole("link", { name: "owner@acme.test" }).getAttribute("href")).toBe("mailto:owner@acme.test");
    expect(within(screen.getByRole("region", { name: "Activity, last 30 days" })).getByText("Checkout errors")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Done automatically for this workspace" })).getByText(/Nothing recorded/)).toBeTruthy();
    const payments = screen.getByRole("region", { name: "Payments" });
    expect(within(payments).getByText(/\$10\.00 refunded/)).toBeTruthy();
    expect(within(payments).getByText("$40.00")).toBeTruthy();
    const support = screen.getByRole("region", { name: "Support conversations" });
    expect(within(support).getByRole("link", { name: "Refund" }).getAttribute("href")).toBe("/founder/support/lead_1");
    expect(within(support).getByText(/Passed to you/)).toBeTruthy();
  });
  it("lists the features this workspace uses, with change, unused and not-read features", () => {
    const at = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
    const uses = Object.fromEntries(FEATURES.map((f) => [f.id, [] as FeatureUse[]])) as Record<FeatureId, FeatureUse[] | null>;
    uses.secrets = [{ org: "o", at: at(1) }, { org: "o", at: at(2) }, { org: "o", at: at(40) }];
    uses.flags = [{ org: "o", at: at(45) }];
    uses.auditor_room = null;
    render(createElement(WorkspaceProfileView, { p: profile, features: workspaceFeatures(uses, now) }));
    const card = screen.getByRole("region", { name: "Features in use" });
    expect(within(card).getByText(/V19 Secrets/).textContent).toContain("2 in 30 days");
    expect(within(card).getByText("up from 1")).toBeTruthy();
    expect(within(card).getByText("stopped this month")).toBeTruthy();
    expect(card.textContent).toContain("Not used in 60 days: Change tickets");
    expect(card.textContent).toContain("Not read: Auditor Room.");
    expect(within(card).getByRole("link", { name: "Feature adoption" }).getAttribute("href")).toBe("/founder/usage#adoption-heading");
    expect(within(card).getByRole("img", { name: "Uses per week, last 8 weeks, oldest first: 0, 0, 1, 0, 0, 0, 0, 2" })).toBeTruthy();
  });
  it("says when feature records could not be read, and leaves the card out when not asked", () => {
    render(createElement(WorkspaceProfileView, { p: profile, features: null }));
    expect(within(screen.getByRole("region", { name: "Features in use" })).getByText(/could not be read/)).toBeTruthy();
    cleanup();
    render(createElement(WorkspaceProfileView, { p: profile }));
    expect(screen.queryByRole("region", { name: "Features in use" })).toBeNull();
  });
});
