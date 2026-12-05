/** @vitest-environment jsdom */
import {createElement} from "react";
import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
const m = vi.hoisted(() => ({listeners: new Set<() => void>(), revision: 0, client: {config: {}, subscribeContext: (fn: () => void) => {m.listeners.add(fn); return () => {m.listeners.delete(fn);};}, getContextRevision: () => m.revision, listAgentSkills: vi.fn(), integrationStatus: vi.fn(), airflowConnection: vi.fn(), updateAgentSkill: vi.fn(), startIntegrationConnection: vi.fn(), listSlackChannels: vi.fn(), validateGitHubReadOnly: vi.fn(), verifyExistingGitHubConnection: vi.fn(), confirmExistingGitHubConnection: vi.fn(), reloadGitHubReconnectStatus: vi.fn(), githubReconnectNeedsReload: () => false}}));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({desktopClient: m.client}));
vi.mock("@tauri-apps/plugin-shell", () => ({open: vi.fn()}));
vi.mock("../../../desktop/src/components/OutlookIntegrationCard", () => ({OutlookIntegrationCard: () => null}));
import {PluginsSkillsView} from "../../../desktop/src/views/PluginsSkillsView";
const ok = (data: unknown) => ({ok: true, data});
const skill = {id: "safe-change", name: "Safe change", description: "Existing governed workflow", category: "GitHub", toolNames: [], status: "enabled", installedAt: null, updatedAt: null};
const KEY = "v19.appsSkills.collapsedGroups";
function show() {return render(createElement(PluginsSkillsView, {onOpenSettings() {}, onOpenAirflow() {}, canManage: true}));}
const chips = () => within(screen.getByRole("group", {name: "Filter apps by category"}));
const appRows = () => within(screen.getByRole("region", {name: "App connection rows"}));
beforeEach(() => {
  vi.resetAllMocks(); localStorage.clear(); m.revision++;
  m.client.listAgentSkills.mockResolvedValue(ok({skills: [skill], storageAvailable: true}));
  m.client.integrationStatus.mockResolvedValue(ok({configuration: {github: true, slack: true, teams: true, linear: true}, github: {status: "not_connected", repositorySelection: "selected"}, cloud: [], collaboration: []}));
  m.client.airflowConnection.mockResolvedValue(ok({status: "not_connected"}));
});
afterEach(cleanup);

it("renders an All chip plus one chip per present category with counts", async () => {
  show(); await screen.findByText("Safe change");
  const buttons = chips().getAllByRole("button");
  expect(buttons.map(button => button.textContent)).toEqual(["All 8", "Source control 1", "Collaboration 2", "Work management 1", "Cloud delivery 3", "Batch automation 1"]);
  expect(chips().getByRole("button", {name: "All 8"}).getAttribute("aria-pressed")).toBe("true");
});

it("filters to one category, combines with search, and All resets", async () => {
  show(); await screen.findByText("Safe change");
  fireEvent.click(chips().getByRole("button", {name: "Cloud delivery 3"}));
  expect(chips().getByRole("button", {name: "Cloud delivery 3"}).getAttribute("aria-pressed")).toBe("true");
  expect(chips().getByRole("button", {name: "All 8"}).getAttribute("aria-pressed")).toBe("false");
  expect(appRows().getByText("AWS ECS")).toBeTruthy();
  expect(appRows().queryByText("Slack")).toBeNull();
  fireEvent.change(screen.getByRole("searchbox", {name: "Search apps and skills"}), {target: {value: "azure"}});
  expect(chips().getByRole("button", {name: "Cloud delivery 1"}).getAttribute("aria-pressed")).toBe("true");
  expect(appRows().getByText("Microsoft Azure")).toBeTruthy();
  expect(appRows().queryByText("AWS ECS")).toBeNull();
  fireEvent.change(screen.getByRole("searchbox", {name: "Search apps and skills"}), {target: {value: ""}});
  fireEvent.click(chips().getByRole("button", {name: "All 8"}));
  expect(appRows().getByText("Slack")).toBeTruthy();
  expect(appRows().getByText("AWS ECS")).toBeTruthy();
});

it("collapses a category group, hides its rows and remembers it on this device", async () => {
  const view = show(); await screen.findByText("Safe change");
  const toggle = appRows().getByRole("button", {name: /^Collaboration/});
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  const body = document.getElementById(toggle.getAttribute("aria-controls")!)!;
  expect(within(body).getByText("Slack")).toBeTruthy();
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(appRows().queryByText("Slack")).toBeNull();
  expect(appRows().queryByText("Microsoft Teams")).toBeNull();
  expect(appRows().getByText("GitHub")).toBeTruthy();
  expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(["Collaboration"]);
  view.unmount(); show(); await screen.findByText("Safe change");
  expect(appRows().getByRole("button", {name: /^Collaboration/}).getAttribute("aria-expanded")).toBe("false");
  expect(appRows().queryByText("Slack")).toBeNull();
  fireEvent.click(appRows().getByRole("button", {name: /^Collaboration/}));
  expect(appRows().getByText("Slack")).toBeTruthy();
  expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual([]);
});

it("ignores unreadable remembered state and puts groups needing attention first", async () => {
  localStorage.setItem(KEY, "not json");
  m.client.integrationStatus.mockResolvedValue(ok({configuration: {github: true, slack: true, teams: true, linear: true}, github: {status: "not_connected", repositorySelection: "selected"}, cloud: [], collaboration: [{provider: "linear", status: "revoked"}]}));
  show(); await screen.findByText("Safe change");
  const toggles = appRows().getAllByRole("button", {expanded: true});
  expect(toggles[0].textContent).toContain("Work management");
  expect(toggles[0].textContent).toContain("Needs attention");
  expect(toggles.every(toggle => toggle.getAttribute("aria-expanded") === "true")).toBe(true);
});

it("shows skeleton rows while skills are loading", async () => {
  let resolve!: (value: unknown) => void;
  m.client.listAgentSkills.mockReturnValueOnce(new Promise(done => {resolve = done;}));
  show();
  const status = screen.getByText("Loading skills…").closest('[role="status"]')!;
  expect(status.getAttribute("aria-busy")).toBe("true");
  expect(status.querySelectorAll('[aria-hidden="true"].studio-skeleton-row').length).toBeGreaterThanOrEqual(4);
  await act(async () => {resolve(ok({skills: [skill], storageAvailable: true}));});
  expect(screen.queryByText("Loading skills…")).toBeNull();
  expect(screen.getByText("Safe change")).toBeTruthy();
});
