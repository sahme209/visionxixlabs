/** @vitest-environment jsdom */
import {createElement} from "react";
import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {afterEach, beforeEach, expect, it, vi} from "vitest";

const m = vi.hoisted(() => ({read: vi.fn(), updates: vi.fn(), client: {config: {apiBase: "https://fixture.invalid", sessionToken: "axm.desk.synthetic"}, getContextRevision: () => 1, subscribeContext: () => () => {}}}));
vi.mock("@tauri-apps/api/core", () => ({invoke: vi.fn()}));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({desktopClient: m.client}));
vi.mock("../../../desktop/src/lib/ticketDirectoryClient", () => ({
  readTicketDirectory: m.read, readIncidentUpdates: m.updates,
  readIncidentAssignment: vi.fn(), saveIncidentAssignment: vi.fn(), readIncidentCollection: vi.fn(), readIncidentCollectionReceipt: vi.fn(),
  saveIncidentCollection: vi.fn(), readIncidentRemediationReview: vi.fn(), changeIncidentStatus: vi.fn(), saveIncidentUpdate: vi.fn(),
  readIncidentReportReleases: vi.fn(), reportDeploymentIncident: vi.fn(), readIncidentActivity: vi.fn(), readIncidentTriage: vi.fn(),
  readTicketReleaseLinks: vi.fn(), readIncidentRelease: vi.fn(),
}));
import {TICKETS_TAB_KEY, TicketsDirectoryView, ticketTab} from "../../../desktop/src/views/TicketsDirectoryView";
import {setNavigationIntent, takeNavigationIntent} from "../../../desktop/src/lib/navigationIntent";
import type {VerifiedDesktopIdentity} from "../../../desktop/src/lib/desktopClient";
import type {TicketRecord} from "../../../lib/tauri/ticketDirectoryContract";

const identity: VerifiedDesktopIdentity = {
  kind: "desktop_session", userId: "me", organizationId: "fixture-workspace", capabilities: ["workspace:read"],
  access: {allowed: true, code: "active", title: "Active", message: "Synthetic", planTier: "test", billingStatus: "active", accessRequestPath: "/access", pricingPath: "/pricing"},
};
const instant = "2026-11-20T12:00:00.000Z";
const incident = (id: string, status: string, severity: string, owner?: object) => ({kind: "incident", id, title: id, status, severity, releaseId: `release-${id}`,
  summary: null, reportedAt: instant, mitigatedAt: null, resolvedAt: status === "resolved" ? instant : null, ...(owner ? {owner} : {})});
const change = (id: string, status: string) => ({kind: "change", id, title: id, reference: id.toUpperCase(), type: "change_request", provider: "jira", status, priority: "normal", observedAt: instant, relatedReleases: 0});
// Recorded (newest-first) order from the directory.
const records = [
  incident("low-theirs", "open", "low", {state: "assigned", userId: "someone", displayName: "Someone"}),
  change("change-progress", "in_progress"),
  incident("critical-open", "open", "critical", {state: "assigned", userId: "someone", displayName: "Someone"}),
  incident("mine-open", "open", "low", {state: "assigned", userId: "me", displayName: "Me"}),
  change("change-pending", "pending"),
  incident("mitigated", "mitigated", "high", {state: "assigned", userId: "someone", displayName: "Someone"}),
  change("change-approved", "approved"),
  incident("resolved", "resolved", "high"),
  change("change-done", "implemented"),
  incident("unowned-open", "open", "medium", {state: "unassigned"}),
];
const data = {workspaceId: identity.organizationId, actorId: identity.userId, assignmentAvailable: true,
  sources: {incidents: {state: "available", limited: false}, changes: {state: "available", limited: false}}, records};

const show = () => render(createElement(TicketsDirectoryView, {identity, revision: 1, onOpenReleases: vi.fn()}));
const rowTitles = () => within(screen.getByRole("navigation", {name: "Select a ticket"})).getAllByRole("button").map(row => row.querySelector("span:nth-of-type(2)")?.textContent);
const tab = (name: string) => screen.getByRole("tab", {name: new RegExp(`^${name}`)});

beforeEach(() => {
  localStorage.clear();
  setNavigationIntent(null);
  vi.clearAllMocks();
  m.read.mockResolvedValue(data);
  m.updates.mockResolvedValue({workspaceId: identity.organizationId, actorId: identity.userId, incidentId: "x", releaseId: "x", canWrite: false, limited: false, notes: []});
});
afterEach(cleanup);

it("assigns every recorded status to one tab", () => {
  expect(records.map(row => [row.id, ticketTab(row as TicketRecord)])).toEqual([
    ["low-theirs", "open"], ["change-progress", "open"], ["critical-open", "open"], ["mine-open", "open"], ["change-pending", "waiting"],
    ["mitigated", "waiting"], ["change-approved", "waiting"], ["resolved", "done"], ["change-done", "done"], ["unowned-open", "open"],
  ]);
});

it("shows Open first with counts, orders what needs me first and keeps recorded order inside each stage", async () => {
  show();
  await screen.findByRole("navigation", {name: "Select a ticket"});
  fireEvent.click(screen.getByRole("button", {name: /^All tickets/}));
  expect(tab("Open").getAttribute("aria-selected")).toBe("true");
  expect([tab("Open"), tab("Waiting"), tab("Done")].map(node => node.textContent)).toEqual(["Open5", "Waiting3", "Done2"]);
  expect(rowTitles()).toEqual(["critical-open", "mine-open", "unowned-open", "low-theirs", "change-progress"]);
  // The first (most urgent) row is the one selected and tabbable.
  expect(screen.getByRole("heading", {name: "critical-open"})).toBeTruthy();

  fireEvent.click(tab("Waiting"));
  expect(rowTitles()).toEqual(["change-pending", "mitigated", "change-approved"]);
  fireEvent.click(tab("Done"));
  expect(rowTitles()).toEqual(["resolved", "change-done"]);
});

it("combines tabs with the existing filters and search", async () => {
  show();
  await screen.findByRole("navigation", {name: "Select a ticket"});
  // Default All tickets filter: finished tickets wait on the Done tab.
  expect(tab("Done").textContent).toBe("Done2");
  fireEvent.click(screen.getByRole("button", {name: /^Changes/}));
  expect([tab("Open"), tab("Waiting"), tab("Done")].map(node => node.textContent)).toEqual(["Open1", "Waiting2", "Done1"]);
  expect(rowTitles()).toEqual(["change-progress"]);
  fireEvent.change(screen.getByRole("searchbox", {name: "Search tickets"}), {target: {value: "CHANGE-DONE"}});
  expect(screen.getByRole("status").textContent).toBe("No open tickets match. Done has 1.");
  fireEvent.click(tab("Done"));
  expect(rowTitles()).toEqual(["change-done"]);
});

it("remembers the selected tab on this device and ignores unknown stored values", async () => {
  show();
  await screen.findByRole("navigation", {name: "Select a ticket"});
  fireEvent.click(tab("Waiting"));
  expect(localStorage.getItem(TICKETS_TAB_KEY)).toBe("waiting");
  cleanup();
  show();
  await screen.findByRole("navigation", {name: "Select a ticket"});
  expect(tab("Waiting").getAttribute("aria-selected")).toBe("true");
  cleanup();
  localStorage.setItem(TICKETS_TAB_KEY, "archived");
  show();
  await screen.findByRole("navigation", {name: "Select a ticket"});
  expect(tab("Open").getAttribute("aria-selected")).toBe("true");
});

it("applies the assigned_to_me hint on mount: My work on the Open tab, then clears it", async () => {
  localStorage.setItem(TICKETS_TAB_KEY, "done");
  setNavigationIntent({view: "tickets", filter: "assigned_to_me"});
  show();
  await screen.findByRole("navigation", {name: "Select a ticket"});
  expect(screen.getByRole("button", {name: /^My work/}).getAttribute("aria-pressed")).toBe("true");
  expect(tab("Open").getAttribute("aria-selected")).toBe("true");
  expect(rowTitles()).toEqual(["mine-open"]);
  cleanup();
  show();
  await screen.findByRole("navigation", {name: "Select a ticket"});
  expect(within(screen.getByRole("group", {name: "Ticket filters"})).getByRole("button", {name: /^All tickets/}).getAttribute("aria-pressed")).toBe("true");
});

it("applies the assigned_to_me hint when it arrives while Tickets is already open", async () => {
  show();
  await screen.findByRole("navigation", {name: "Select a ticket"});
  fireEvent.click(tab("Waiting"));
  act(() => setNavigationIntent({view: "deployment-requests", filter: "failed_runs"}));
  expect(tab("Waiting").getAttribute("aria-selected")).toBe("true");
  act(() => setNavigationIntent({view: "tickets", filter: "assigned_to_me"}));
  expect(screen.getByRole("button", {name: /^My work/}).getAttribute("aria-pressed")).toBe("true");
  expect(tab("Open").getAttribute("aria-selected")).toBe("true");
  expect(rowTitles()).toEqual(["mine-open"]);
});

it("leaves the Production changes hint for the page and asks the page to show Tickets for Assigned to me", async () => {
  const onShowTickets = vi.fn();
  render(createElement(TicketsDirectoryView, {identity, revision: 1, onOpenReleases: vi.fn(), onShowTickets}));
  await screen.findByRole("navigation", {name: "Select a ticket"});
  act(() => setNavigationIntent({view: "tickets", filter: "production_changes"}));
  expect(onShowTickets).not.toHaveBeenCalled();
  expect(takeNavigationIntent("tickets", "production_changes")).toEqual({view: "tickets", filter: "production_changes"});
  act(() => setNavigationIntent({view: "tickets", filter: "assigned_to_me"}));
  expect(onShowTickets).toHaveBeenCalledTimes(1);
});
