// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { WorkspaceProfileView } from "../WorkspaceProfileView";
import { workspaceProfile } from "@/lib/founder/workspaceLookup";
afterEach(cleanup);

const now = new Date();
const profile = workspaceProfile({
  organizationId: "org_paying_abc123",
  plan: { tier: "pro", status: "past_due", trialEndsAt: null, currentPeriodEndsAt: null, cancelAtPeriodEnd: true, stripeCustomerId: "cus_123" },
  members: [{ email: "owner@acme.test", name: "Dana", role: "owner", joinedAt: new Date(now.getTime() - 60 * 86_400_000).toISOString(), accepted: true }],
  invoices: [{ amountCents: 20_000, status: "open", dueAt: new Date(now.getTime() - 86_400_000).toISOString(), paidAt: null, stripeInvoiceId: "in_late", livemode: true }],
  deployments: [{ repository: "acme/api", conclusion: "failure", status: "completed", at: now.toISOString() }],
  deployments30: 1, failedDeployments30: 1, aiCalls30: 3, lastActiveAt: now.toISOString(),
  openIncidents: [{ title: "Checkout errors", severity: "high", at: now.toISOString() }], negativeFeedback30: 0,
  automatic: [], testMode: false,
}, now);

describe("WorkspaceProfileView", () => {
  it("shows plan, money, people, activity and automatic actions", () => {
    render(createElement(WorkspaceProfileView, { p: profile }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/Workspace …abc123/);
    const plan = screen.getByRole("region", { name: "Plan and money" });
    expect(within(plan).getByText(/Card payment failed · set to cancel/)).toBeTruthy();
    expect(within(plan).getByText("Overdue")).toBeTruthy();
    expect(within(plan).getByRole("link", { name: "Open customer" }).getAttribute("href")).toBe("https://dashboard.stripe.com/customers/cus_123");
    expect(within(screen.getByRole("region", { name: "People (1)" })).getByRole("link", { name: "owner@acme.test" }).getAttribute("href")).toBe("mailto:owner@acme.test");
    expect(within(screen.getByRole("region", { name: "Activity, last 30 days" })).getByText("Checkout errors")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Done automatically for this workspace" })).getByText(/Nothing recorded/)).toBeTruthy();
  });
});
