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

import {readFileSync} from "node:fs";
import {TicketsDirectoryView} from "../../../desktop/src/views/TicketsDirectoryView";
import type {VerifiedDesktopIdentity} from "../../../desktop/src/lib/desktopClient";
import {looksLikeRawId, orderForOnCall, shortRecordId, shortTicketReference, ticketAge} from "../ticketListPresentation";

// Guards the Tickets list Samir flagged on 0.1.43: rows clipped on the left, chips past the card
// edge, uneven chip widths and raw depinc_… ids as the first line of every row.

const identity: VerifiedDesktopIdentity = {
  kind: "desktop_session", userId: "me", organizationId: "fixture-workspace", capabilities: ["workspace:read"],
  access: {allowed: true, code: "active", title: "Active", message: "Synthetic", planTier: "test", billingStatus: "active", accessRequestPath: "/access", pricingPath: "/pricing"},
};
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const depinc = (hex: string, env: string | null, severity: string, minutes: number, owner?: object) => ({
  kind: "incident", id: `depinc_${hex.repeat(32 / hex.length)}`, title: `Deployment to ${env ?? "Server staging"} failed`, status: "open", severity,
  releaseId: "cmxcjk0p8000e08l2powl86f3", releaseContext: env ? {application: "acme/app", environment: env} : null,
  summary: null, reportedAt: minutesAgo(minutes), mitigatedAt: null, resolvedAt: null, owner: owner ?? {state: "unassigned"},
});
const records = [
  depinc("b0a7", "Desktop release", "low", 90),
  depinc("5e83", "Desktop candidate", "high", 300),
  depinc("4c25", null, "medium", 30),
  depinc("8d41", "Production", "high", 12, {state: "assigned", userId: "u2", displayName: "Priya Patel"}),
];
const data = {workspaceId: identity.organizationId, actorId: identity.userId, assignmentAvailable: true,
  sources: {incidents: {state: "available", limited: false}, changes: {state: "available", limited: false}}, records};
const show = () => render(createElement(TicketsDirectoryView, {identity, revision: 1, onOpenReleases: vi.fn()}));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  m.read.mockResolvedValue(data);
  m.updates.mockResolvedValue({workspaceId: identity.organizationId, actorId: identity.userId, incidentId: "x", releaseId: "x", canWrite: false, limited: false, notes: []});
});
afterEach(cleanup);

it("leads every row with severity and age, then what broke, then where · owner · short reference", async () => {
  show();
  const rows = within(await screen.findByRole("navigation", {name: "Select a ticket"})).getAllByRole("button");
  // Most urgent first, newest first inside one severity.
  expect(rows.map(row => row.querySelector(".studio-ticket-row-title")?.textContent)).toEqual([
    "Deployment to Production failed", "Deployment to Desktop candidate failed", "Deployment to Server staging failed", "Deployment to Desktop release failed",
  ]);
  const first = rows[0];
  expect(first.querySelector(".studio-ticket-list-meta > .studio-ticket-chip")?.textContent).toBe("high");
  expect(first.querySelector(".studio-ticket-age")?.textContent).toBe("12m ago");
  expect([...first.querySelectorAll(".studio-ticket-row-facts > span")].map(node => node.textContent)).toEqual(["Production", "Priya Patel", "INC-8D418D"]);
  for (const row of rows) {
    // No raw record id is ever visible text in a row; the full id stays on hover only.
    const visible = [...row.querySelectorAll("span, small")].filter(node => !node.children.length).map(node => node.textContent ?? "");
    expect(visible.filter(text => looksLikeRawId(text) || text.includes("depinc_"))).toEqual([]);
    expect(row.querySelector(".studio-ticket-reference")?.getAttribute("title")).toMatch(/^depinc_/);
  }
});

it("never shows Unavailable or an empty triage target in the selected ticket", async () => {
  show();
  const details = within(await screen.findByRole("article", {name: "Selected ticket details"}));
  expect(details.getByText("INC-8D418D").getAttribute("title")).toMatch(/^depinc_8d41/);
  expect(details.queryByText(/^depinc_/)).toBeNull();
  expect(details.queryByText("Unavailable")).toBeNull();
  expect(details.queryByText("No triage target recorded")).toBeNull();
  expect(details.queryByText("cmxcjk0p8000e08l2powl86f3")).toBeNull();
  // Where the linked release can be opened, the header names it by its link, not by a shortened id.
  expect(details.queryByText("cmxcjk0p…")).toBeNull();
  expect(details.getByText("Production")).toBeTruthy();
});

it("keeps the list from scrolling sideways and every chip inside its row (CSS guard)", () => {
  const css = readFileSync("desktop/src/styles/craft.css", "utf8");
  const rule = (selector: string) => {
    const at = css.lastIndexOf(`${selector} {`);
    expect(at, `missing rule ${selector}`).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf("}", at));
  };
  expect(rule(".studio-tickets .studio-tickets-workbench nav")).toMatch(/overflow-x:\s*hidden/);
  const row = rule(".studio-tickets .studio-tickets-workbench nav button");
  expect(row).toMatch(/min-width:\s*0/);
  expect(row).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  expect(row).toMatch(/box-sizing:\s*border-box/);
  // Chips share one minimum width so severities line up; they never shrink or wrap.
  expect(rule(".studio-tickets .studio-ticket-list-meta .studio-ticket-chip")).toMatch(/min-width:\s*72px/);
  expect(rule(".studio-tickets .studio-ticket-list-meta")).toMatch(/min-width:\s*0/);
  expect(rule(".studio-tickets .studio-ticket-row-title")).toMatch(/-webkit-line-clamp:\s*2/);
  expect(rule(".studio-tickets .studio-ticket-row-facts")).toMatch(/overflow:\s*hidden/);
  // On a narrow list the reference drops to its own line instead of squeezing environment and owner.
  expect(css).toMatch(/@media \(max-width: 1100px\) \{\s*\.studio-tickets \.studio-ticket-row-facts \{ flex-wrap: wrap;/);
});

it("orders for on-call and shortens references and ids", () => {
  expect(orderForOnCall(records as never[]).map((row: {severity: string}) => row.severity)).toEqual(["high", "high", "medium", "low"]);
  expect(shortTicketReference({kind: "incident", id: "depinc_b0a70279b38837dbb128e398dc5fb334", severity: "high", reportedAt: ""})).toBe("INC-B0A702");
  expect(shortTicketReference({kind: "change", id: "c1", priority: "normal", reference: "CHG-2291"})).toBe("CHG-2291");
  expect(shortTicketReference({kind: "change", id: "internal-change", priority: "normal", reference: ""})).toBe("CHG-INTERN");
  expect(shortRecordId("cmxcjk0p8000e08l2powl86f3")).toBe("cmxcjk0p…");
  expect(looksLikeRawId("depinc_b0a70279b38837dbb128e398dc5fb334")).toBe(true);
  expect(looksLikeRawId("Deployment to Production failed")).toBe(false);
  const now = Date.parse("2026-12-09T12:00:00Z");
  expect(ticketAge("2026-12-09T11:59:40Z", now)).toBe("just now");
  expect(ticketAge("2026-12-09T09:00:00Z", now)).toBe("3h ago");
  expect(ticketAge("2026-12-07T12:00:00Z", now)).toBe("2d ago");
  expect(ticketAge("not a date", now)).toBe("");
});
