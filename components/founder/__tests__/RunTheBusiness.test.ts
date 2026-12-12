// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { RunTheBusiness, rolloutText, stripeEventText } from "../RunTheBusiness";
import type { FounderOperations } from "@/lib/founder/founderOperations";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const now = new Date().toISOString();
const data: FounderOperations = {
  generatedAt: now,
  money: { openInvoices: 2, openInvoiceCents: 120_000, overdueInvoices: 1, overdueInvoiceCents: 20_000, pastDuePlans: 0, trialsEndingSoon: 3, cancellingPlans: 1, refunds30: 1, refunds30Cents: 1_500, openDisputes: 0, openDisputeCents: 0, lostDisputes: 0, lastStripeEventAt: now, stripeEvents7: 12, stripeEventTypes7: [{ type: "invoice.paid", count: 9 }] },
  platform: null,
  checklist: { state: { done: { w9: { at: now, by: "founder@example.test" } } }, version: 4 },
  customers: { rows: [{ organizationId: "org_paying_abc123", score: 30, band: "at_risk", reasons: ["Card payment failed", "No activity for over 30 days"], paying: true, tier: "pro", lastActiveAt: null, deployments30: 0, aiCalls30: 0, members: 2 }], bands: { healthy: 4, watch: 1, at_risk: 1, new: 2 }, payingAtRisk: 1 },
  releases: { latest: { version: "0.1.31", publishedAt: now, url: "https://example.test/r", downloads: 42, byPlatform: [{ platform: "Mac", downloads: 30 }, { platform: "Windows", downloads: 12 }] }, daysSinceLatest: 0, releases30: 3, downloadsAllTime: 120, recent: [{ version: "0.1.31", publishedAt: now, url: "https://example.test/r", downloads: 42, byPlatform: [{ platform: "Mac", downloads: 30 }, { platform: "Windows", downloads: 12 }] }] },
  updateRollout: {},
  website: { commit: "abc1234", ref: "main", deploymentId: "dpl_x" },
  costs: { mappedToolsCents: 4_000, mappedLaborCents: 0, mapSaved: true, aiProviderCost30Cents: 1_500, revenue30Cents: 3_000 },
  billing: [
    { kind: "overdue_invoice", organizationId: "org_late_inv001", amountCents: 20_000, at: now, days: 16, handled: "Stripe sent the invoice with its payment link; reminders follow the Stripe account's settings.", automatic: true, stripeUrl: "https://dashboard.stripe.com/invoices/in_123" },
    { kind: "trial_ending", organizationId: "org_trial_xyz789", at: now, days: 2, handled: "No automatic message about the trial ending recorded yet.", automatic: false, stripeUrl: null },
  ],
  leads: { version: 2, waitingOverDay: 1, rows: [
    { id: "lead_old", name: "Dana Lee", email: "dana@example.test", company: "Acme Bank", message: "We need change approvals for 40 teams.", source: "website-request", createdAt: new Date(Date.now() - 30 * 3_600_000).toISOString(), answered: null, waitingHours: 30 },
    { id: "lead_done", name: null, email: "sam@example.test", company: null, message: null, source: "cloud-studio", createdAt: now, answered: { at: now, by: "founder@example.test" }, waitingHours: 0 },
  ] },
};

describe("RunTheBusiness", () => {
  it("leads with what needs attention and says when a part could not be read", () => {
    render(createElement(RunTheBusiness, { data }));
    const attention = screen.getByRole("region", { name: "Needs attention" });
    expect(within(attention).getByText(/1 invoice past due \(\$200\)/)).toBeTruthy();
    expect(within(attention).getByText(/1 workspace set to cancel/)).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Platform health" })).getByRole("status").textContent).toMatch(/could not be read/);
    expect(within(screen.getByRole("region", { name: "Money operations" })).getByText("$1,200")).toBeTruthy();
    expect(within(attention).getByText(/1 paying workspace at risk/)).toBeTruthy();
    const health = screen.getByRole("region", { name: "Customer health" });
    expect(within(health).getByText("Workspace …abc123")).toBeTruthy();
    expect(within(health).getByText("Card payment failed · No activity for over 30 days")).toBeTruthy();
    expect(within(health).getByRole("link", { name: "See every workspace" }).getAttribute("href")).toBe("/founder/workspaces");
    const costs = screen.getByRole("region", { name: "Monthly costs and margin" });
    expect(within(costs).getByText("−$25.00")).toBeTruthy();
    expect(within(costs).getByText("Spending more than collected")).toBeTruthy();
    const rel = screen.getByRole("region", { name: "V19 releases" });
    expect(within(rel).getAllByText("0.1.31").length).toBe(2);
    expect(within(rel).getByText("Mac 30 · Windows 12")).toBeTruthy();
    expect(within(rel).getByText("abc1234")).toBeTruthy();
    expect(within(rel).getByText("Download only")).toBeTruthy();
    expect(within(rel).getByRole("link", { name: "Desktop update rollout" }).getAttribute("href")).toContain("desktop-update-rollout.yml");
    const bill = screen.getByRole("region", { name: "Billing follow-ups" });
    expect(within(bill).getByText("16 days overdue")).toBeTruthy();
    expect(within(bill).getByText("Ends in 2 days")).toBeTruthy();
    expect(within(bill).getByText("Workspace …inv001")).toBeTruthy();
    expect(within(bill).getByText("No automatic message about the trial ending recorded yet.")).toBeTruthy();
    expect(within(bill).getAllByRole("link", { name: "Open in Stripe" }).map((a) => a.getAttribute("href"))).toEqual(["https://dashboard.stripe.com/invoices/in_123"]);
    expect(within(attention).getByRole("link", { name: /1 invoice past due/ }).getAttribute("href")).toBe("#billing-follow-ups");
    expect(within(health).getByText(/4 healthy · 1 watch · 1 at risk · 2 new/)).toBeTruthy();
  });
  it("lists contact requests waiting first and marks one answered at the version read", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { version: 3, state: { answered: { lead_done: { at: now, by: "f" }, lead_old: { at: now, by: "f" } } } } }) });
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(RunTheBusiness, { data }));
    expect(within(screen.getByRole("region", { name: "Needs attention" })).getByText(/1 contact request waiting over a day/)).toBeTruthy();
    const box = screen.getByRole("region", { name: "Contact requests" });
    expect(within(box).getByText("1 waiting for you, oldest first. V19 Support answered the rest on its own.")).toBeTruthy();
    expect(within(box).getByText(/waiting 30 hours/)).toBeTruthy();
    expect(within(box).getByRole("link", { name: "Reply by email" }).getAttribute("href")).toBe("mailto:dana@example.test");
    // The reply is the one thing the request asks for, so it is the solid primary button; marking is secondary.
    expect(within(box).getByRole("link", { name: "Reply by email" }).className).toContain("bg-white text-black");
    expect(within(box).getByRole("button", { name: "Mark answered" }).className).toContain("border-white/15");
    fireEvent.click(within(box).getByRole("button", { name: "Mark answered" }));
    await waitFor(() => expect(within(box).getByText(/^Every request has been answered\./)).toBeTruthy());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ leadId: "lead_old", answered: true, expectedVersion: 2 });
  });
  it("ticks an owner item and saves it at the version read", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { version: 5, state: { done: { w9: { at: now, by: "f" }, stripe_ach: { at: now, by: "f" } } } } }) });
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(RunTheBusiness, { data }));
    const box = screen.getByLabelText("Turn on bank transfer payments in Stripe") as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    await waitFor(() => expect((screen.getByLabelText("Turn on bank transfer payments in Stripe") as HTMLInputElement).checked).toBe(true));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ key: "stripe_ach", done: true, expectedVersion: 4 });
  });
  it("explains a conflicting save instead of pretending it worked", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({ ok: false }) }));
    render(createElement(RunTheBusiness, { data }));
    fireEvent.click(screen.getByLabelText("Record the walkthrough videos"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/changed in another tab/);
  });
});

describe("RunTheBusiness security checks", () => {
  it("shows the checks, adds failures to Needs attention and never shows key values", () => {
    render(createElement(RunTheBusiness, { data, security: {
      controls: [{ controlId: "cs.vault.encryption", title: "Credentials encrypted at rest", state: "fail", detail: "Key not set.", checkedAt: now }],
      sealing: { state: "ok", lastSealAt: now, seals7: 150, unsigned7: 0, workspacesBehind: 0 },
      keys: { fieldEncryption: true, auditSigning: false },
    } }));
    const section = screen.getByRole("region", { name: "Security checks" });
    expect(within(section).getByText("Failing")).toBeTruthy();
    expect(within(section).getByText("Not set")).toBeTruthy();
    expect(section.textContent).toMatch(/not an outside audit or certification/);
    expect(section.textContent).not.toMatch(/SOC 2/);
    const attention = screen.getByRole("region", { name: "Needs attention" });
    expect(within(attention).getByText("Security check failing: Credentials encrypted at rest.")).toBeTruthy();
  });

  it("says when security records could not be read and hides the section when not provided", () => {
    render(createElement(RunTheBusiness, { data, security: null }));
    expect(within(screen.getByRole("region", { name: "Security checks" })).getByRole("status").textContent).toMatch(/could not be read/);
    cleanup();
    render(createElement(RunTheBusiness, { data }));
    expect(screen.queryByRole("region", { name: "Security checks" })).toBeNull();
  });
});

describe("RunTheBusiness workspace links", () => {
  it("links each workspace to its own page", () => {
    render(createElement(RunTheBusiness, { data }));
    const health = screen.getByRole("region", { name: "Customer health" });
    expect(within(health).getByRole("link", { name: "Workspace …abc123" }).getAttribute("href")).toBe("/founder/workspaces/org_paying_abc123");
  });
});

describe("in-app update rollout line", () => {
  const base = { mode: "schedule" as const, nextStepAt: null, nextStepPercent: null, reason: null };
  it("says how far a self-updating release has reached and why one was stopped", () => {
    expect(rolloutText(null, "0.1.34")).toBe("Not available right now");
    expect(rolloutText({}, "0.1.31")).toBe("Download only");
    expect(rolloutText({ "0.1.34": { ...base, status: "live", percent: 100 } }, "0.1.34")).toBe("Everyone");
    expect(rolloutText({ "0.1.34": { ...base, status: "live", percent: 10, nextStepAt: "2026-12-05T12:00:00Z", nextStepPercent: 50 } }, "0.1.34")).toBe("10% of installs, 50% from Dec 5");
    expect(rolloutText({ "0.1.34": { ...base, status: "paused", percent: 0, reason: "crash on launch" } }, "0.1.34")).toBe("Paused: crash on launch");
    expect(rolloutText({ "0.1.34": { ...base, status: "pulled", percent: 0 } }, "0.1.34")).toBe("Withdrawn");
  });
  it("names Stripe events in plain words", () => {
    expect(stripeEventText("invoice.paid")).toBe("invoices paid");
    expect(stripeEventText("customer.subscription.deleted")).toBe("plans ended");
    expect(stripeEventText("payout.created")).toBe("payout created");
    render(createElement(RunTheBusiness, { data }));
    expect(screen.getByText("Stripe this week: invoices paid 9")).toBeTruthy();
  });
});

describe("RunTheBusiness engine jobs", () => {
  it("puts a failing scheduled job in Needs attention with a link to it", () => {
    const job = { path: "/api/cron/webhook-queue", name: "Webhook queue", schedule: "* * * * *", scheduleText: "Every minute", cadence: "every_minute" as const, state: "failing" as const, headline: "The last run failed.", nextStep: "Open the job's logs.", lastRunAt: now, nextRunAt: now, typicalMs: 120, recent: [], failuresInARow: 1 };
    render(createElement(RunTheBusiness, { data, engine: { jobs: [job], recorded: true } }));
    const attention = screen.getByRole("region", { name: "Needs attention" });
    const link = within(attention).getByRole("link", { name: "Webhook queue: The last run failed." });
    expect(link.getAttribute("href")).toBe("/founder/engine#job-api-cron-webhook-queue");
    expect(within(attention).getByText("Engine")).toBeTruthy();
  });
});
