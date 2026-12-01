// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { RunTheBusiness } from "../RunTheBusiness";
import type { FounderOperations } from "@/lib/founder/founderOperations";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const now = new Date().toISOString();
const data: FounderOperations = {
  generatedAt: now,
  money: { openInvoices: 2, openInvoiceCents: 120_000, overdueInvoices: 1, overdueInvoiceCents: 20_000, pastDuePlans: 0, trialsEndingSoon: 3, cancellingPlans: 1, refunds30: 1, refunds30Cents: 1_500, openDisputes: 0, openDisputeCents: 0, lostDisputes: 0, lastStripeEventAt: now, stripeEvents7: 12, stripeEventTypes7: [{ type: "invoice.paid", count: 9 }] },
  platform: null,
  checklist: { state: { done: { w9: { at: now, by: "founder@example.test" } } }, version: 4 },
  customers: { rows: [{ organizationId: "org_paying_abc123", score: 30, band: "at_risk", reasons: ["Card payment failed", "No activity in 30 days"], paying: true, tier: "pro", lastActiveAt: null, deployments30: 0, aiCalls30: 0, members: 2 }], bands: { healthy: 4, watch: 1, at_risk: 1, new: 2 }, payingAtRisk: 1 },
  releases: { latest: { version: "0.1.31", publishedAt: now, url: "https://example.test/r", downloads: 42, byPlatform: [{ platform: "Mac", downloads: 30 }, { platform: "Windows", downloads: 12 }] }, daysSinceLatest: 0, releases30: 3, downloadsAllTime: 120, recent: [{ version: "0.1.31", publishedAt: now, url: "https://example.test/r", downloads: 42, byPlatform: [{ platform: "Mac", downloads: 30 }, { platform: "Windows", downloads: 12 }] }] },
  website: { commit: "abc1234", ref: "main", deploymentId: "dpl_x" },
  costs: { mappedToolsCents: 4_000, mappedLaborCents: 0, mapSaved: true, aiProviderCost30Cents: 1_500, revenue30Cents: 3_000 },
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
    expect(within(health).getByText("Card payment failed · No activity in 30 days")).toBeTruthy();
    const costs = screen.getByRole("region", { name: "Monthly costs and margin" });
    expect(within(costs).getByText("−$25.00")).toBeTruthy();
    expect(within(costs).getByText("Spending more than collected")).toBeTruthy();
    const rel = screen.getByRole("region", { name: "V19 releases" });
    expect(within(rel).getAllByText("0.1.31").length).toBe(2);
    expect(within(rel).getByText("Mac 30 · Windows 12")).toBeTruthy();
    expect(within(rel).getByText("abc1234")).toBeTruthy();
    expect(within(health).getByText(/4 healthy · 1 watch · 1 at risk · 2 new/)).toBeTruthy();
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
