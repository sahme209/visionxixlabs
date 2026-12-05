// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { OutreachQueueView } from "../OutreachQueue";
import { outreachQueue } from "@/lib/founder/outreachQueue";
import { workspaceProfile, type ProfileInput } from "@/lib/founder/workspaceLookup";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const now = new Date("2026-12-05T12:00:00Z");
const ago = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const input: ProfileInput = {
  organizationId: "org_quiet1", plan: { tier: "pro", status: "active", trialEndsAt: null, currentPeriodEndsAt: null, cancelAtPeriodEnd: false, stripeCustomerId: null },
  members: [{ email: "dana@acme.test", name: "Dana Lee", role: "owner", joinedAt: ago(90), accepted: true }], invoices: [],
  deployments: [{ repository: "acme/api", conclusion: "success", status: "completed", at: ago(25) }], deployments30: 0, failedDeployments30: 0, aiCalls30: 0,
  lastActiveAt: ago(20), openIncidents: [], negativeFeedback30: 0, automatic: [], testMode: false, payments: [], support: [],
};
const queue = () => outreachQueue([workspaceProfile(input, now)], now);

describe("Reach out today: marking an account contacted", () => {
  it("saves the mark and moves the account to Contacted this week, and Undo brings it back", async () => {
    const at = new Date().toISOString();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { version: 4, log: { contacted: { org_quiet1: { at, by: "f@x.test", action: "quiet-paying" } } } } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: { version: 5, log: { contacted: {} } } })));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(OutreachQueueView, { queue: queue(), version: 3 }));
    fireEvent.click(screen.getByRole("button", { name: "Mark as contacted" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Contacted this week (1)" })).toBeTruthy());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ organizationId: "org_quiet1", action: "quiet-paying", contacted: true, expectedVersion: 3 });
    expect(screen.getByRole("status").textContent).toContain("Everyone on today's list has been contacted");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Mark as contacted" })).toBeTruthy());
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ contacted: false, expectedVersion: 4 });
  });
  it("says so when another tab changed the list, and changes nothing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: false }), { status: 409 })));
    render(createElement(OutreachQueueView, { queue: queue(), version: 0 }));
    fireEvent.click(screen.getByRole("button", { name: "Mark as contacted" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("changed in another tab"));
    expect(screen.queryByRole("heading", { name: /Contacted this week/ })).toBeNull();
  });
  it("turns marking off when the contacted list could not be read", () => {
    render(createElement(OutreachQueueView, { queue: queue(), version: -1 }));
    expect(screen.queryByRole("button", { name: "Mark as contacted" })).toBeNull();
    expect(screen.getByText(/marking is off for now/)).toBeTruthy();
  });
});
