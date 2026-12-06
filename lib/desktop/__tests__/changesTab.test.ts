/** @vitest-environment jsdom */
import {createElement} from "react";
import {afterEach, expect, it, vi} from "vitest";
import {act, cleanup, render, screen} from "@testing-library/react";

const m = vi.hoisted(() => ({changes: vi.fn()}));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({desktopClient: {getProductionChanges: m.changes, acknowledgeProductionChange: vi.fn()}}));
vi.mock("../../../desktop/src/lib/cockpitLinks", () => ({openCockpitPage: vi.fn()}));

import {ChangesView} from "../../../desktop/src/views/ChangesView";
import {WORKSPACE_TABS} from "../../../desktop/src/components/TopBar";
import {ticketsSectionTabs} from "../../../desktop/src/views/TicketsWorkspace";
import {DESKTOP_VIEW_SHORTCUTS} from "../../../desktop/src/lib/customerNavigation";
import {setNavigationIntent} from "../../../desktop/src/lib/navigationIntent";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const data = {canAcknowledge: true, workspaceId: "ws", counts: {unexplained30d: 1, observed30d: 2, halted30d: 0, blocked30d: 0, watchedEnvironments: 1},
  watches: [], changes: [], observed: [{id: "c1", provider: "aws", environment: "prod", actor: "ana", action: "PutRule", resource: "sg-1", occurredAt: "2030-01-02T10:00:00Z", explained: false, explainedBy: null, reason: "No deploy explains it", acknowledgedNote: null, acknowledgedAt: null}]};

it("puts Changes beside Tickets in the tab row, as in the cockpit, with ⌘3", () => {
  const ids = WORKSPACE_TABS.map(tab => tab.id);
  expect(ids.slice(0, 3)).toEqual(["deployment-requests", "tickets", "changes"]);
  expect(DESKTOP_VIEW_SHORTCUTS.changes).toBe("3");
  // Tab order and ⌘ numbers agree for every tab.
  ids.filter(id => id !== "settings").forEach((id, index) => expect((DESKTOP_VIEW_SHORTCUTS as Record<string, string>)[id]).toBe(String(index + 1)));
  expect(ticketsSectionTabs().map(tab => tab.label)).toEqual(["Tickets", "On-call", "Recovery", "Change requests"]);
});

it("shows the Changes page with its heading and opens To review from a Needs you hint", async () => {
  m.changes.mockResolvedValue({ok: true, data});
  render(createElement(ChangesView, {active: true, revision: 1}));
  expect(screen.getByRole("heading", {level: 1, name: "Changes"})).toBeTruthy();
  await screen.findByRole("list", {name: "Unexplained changes to review"});
  act(() => setNavigationIntent({view: "changes", filter: "review"}));
  expect(screen.getByRole("tab", {name: /To review/}).getAttribute("aria-selected")).toBe("true");
});

it("shows a calm notice with Try again when the read fails", async () => {
  m.changes.mockResolvedValueOnce({ok: false, error: "network_error"}).mockResolvedValue({ok: true, data});
  render(createElement(ChangesView, {active: true, revision: 1}));
  const notice = await screen.findByRole("alert");
  expect(notice.className).toContain("read-notice");
  act(() => { screen.getByRole("button", {name: "Try again"}).click(); });
  await screen.findByRole("list", {name: "Unexplained changes to review"});
});
