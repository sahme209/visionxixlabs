/** @vitest-environment jsdom */
import {createElement} from "react";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import {cleanup, fireEvent, render, screen, within} from "@testing-library/react";

const m = vi.hoisted(() => ({deploy: vi.fn(), gateway: vi.fn(), runs: vi.fn(), tickets: vi.fn(), changes: vi.fn(), watch: vi.fn(), guard: vi.fn(), onCall: vi.fn()}));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({desktopClient: {
  config: {apiBase: "https://workspace.example.test", sessionToken: "t"},
  listDeployApprovalsToDecide: m.deploy, listGatewayRequestsToDecide: m.gateway, listDeploymentExecutions: m.runs, getProductionChanges: m.changes, getWatchAttention: m.watch, getGuard: m.guard, getOnCall: m.onCall,
}}));
vi.mock("../../../desktop/src/lib/ticketDirectoryClient", () => ({readTicketDirectory: m.tickets}));

import {Sidebar, needsYouBadges} from "../../../desktop/src/components/Sidebar";
import {TopBar} from "../../../desktop/src/components/TopBar";
import {readNeedsYou, recentFailedRuns, isRunningRun} from "../../../desktop/src/lib/needsYouCounts";
import {readRememberedTab, writeRememberedTab} from "../../../desktop/src/lib/rememberedTab";
import {setNavigationIntent, takeNavigationIntent} from "../../../desktop/src/lib/navigationIntent";
import type {VerifiedDesktopIdentity} from "../../../desktop/src/lib/desktopClient";

const identity = {kind: "desktop_session", userId: "u1", organizationId: "ws", role: "owner", displayName: "Sam", capabilities: ["workspace:read"],
  access: {allowed: true, code: "active", title: "Active", message: "", planTier: "test", billingStatus: "active", accessRequestPath: "/a", pricingPath: "/p"}} as unknown as VerifiedDesktopIdentity;
const NOW = Date.parse("2030-01-02T12:00:00Z");
const run = (id: string, over: Record<string, unknown> = {}) => ({id, repositoryFullName: "acme/app", sourceRef: "main", environmentId: "prod", status: "completed", conclusion: "success", createdAt: "2030-01-02T10:00:00Z", ...over});

beforeEach(() => {
  m.deploy.mockResolvedValue({ok: true, data: {requests: [{id: "a1", repositoryFullName: "acme/app", status: "pending"}, {id: "a2", repositoryFullName: "acme/api", status: "approved"}]}});
  m.gateway.mockResolvedValue({ok: true, data: {requests: [{id: "g1", agentName: "Bot", summary: "restart a service"}]}});
  m.runs.mockResolvedValue({ok: true, data: {executions: [run("r1", {conclusion: "failure"}), run("r2", {repositoryFullName: "acme/api", conclusion: "failure", createdAt: "2030-01-02T09:00:00Z"}), run("r3", {repositoryFullName: "acme/api", createdAt: "2030-01-02T11:00:00Z"})]}});
  m.tickets.mockResolvedValue({workspaceId: "ws", actorId: "u1", assignmentAvailable: true, sources: {changes: {state: "available"}, incidents: {state: "available"}}, records: [
    {kind: "incident", id: "i1", title: "Checkout down", status: "open", owner: {state: "assigned", userId: "u1", displayName: "Sam"}},
    {kind: "incident", id: "i2", title: "Old", status: "resolved", owner: {state: "assigned", userId: "u1", displayName: "Sam"}},
    {kind: "incident", id: "i3", title: "Theirs", status: "open", owner: {state: "assigned", userId: "u2", displayName: "Ana"}},
  ]});
});
afterEach(() => { cleanup(); vi.clearAllMocks(); try { localStorage.clear(); } catch { /* jsdom */ } });

it("counts pending approvals, failed runs still failing and open tickets assigned to me", async () => {
  const counts = await readNeedsYou(identity, new AbortController().signal, NOW);
  expect(counts.approvals).toBe(2);
  expect(counts.failedRuns).toBe(1); // acme/api failed, then succeeded later
  expect(counts.tickets).toBe(1);
  expect(counts.items.map(item => item.id)).toEqual(["approval:a1", "gateway:g1", "run:r1", "ticket:i1"]);
});

it("counts unexplained production changes nobody has reviewed, for this workspace only", async () => {
  const observed = (id: string, over: Record<string, unknown> = {}) => ({id, provider: "aws", environment: "prod", actor: "ana", action: "PutRule", resource: "sg-1", occurredAt: "2030-01-02T10:00:00Z", explained: false, explainedBy: null, reason: "", acknowledgedNote: null, acknowledgedAt: null, ...over});
  m.changes.mockResolvedValue({ok: true, data: {canAcknowledge: true, workspaceId: "ws", counts: {}, changes: [], observed: [observed("c1"), observed("c2", {explained: true}), observed("c3", {acknowledgedAt: "2030-01-02T11:00:00Z"})]}});
  const counts = await readNeedsYou(identity, new AbortController().signal, NOW);
  expect(counts.changes).toBe(1);
  expect(counts.items.find(item => item.kind === "change")).toEqual({id: "change:c1", kind: "change", title: "ana changed sg-1 in prod", since: "2030-01-02T10:00:00Z", detail: "no V19 deploy explains it", by: "ana", facts: [{label: "Environment", value: "prod"}, {label: "What changed", value: "sg-1"}]});
  expect(needsYouBadges("changes", counts)).toEqual([expect.objectContaining({count: 1, tone: "red", intent: {view: "changes", filter: "review"}})]);
  m.changes.mockResolvedValue({ok: true, data: {canAcknowledge: true, workspaceId: "other", counts: {}, changes: [], observed: [observed("c1")]}});
  expect((await readNeedsYou(identity, new AbortController().signal, NOW)).changes).toBeUndefined();
});

it("leaves a count unknown (never 0) when its read fails or is not for this person", async () => {
  m.deploy.mockResolvedValue({ok: false});
  m.runs.mockRejectedValue(new Error("offline"));
  m.tickets.mockResolvedValue({workspaceId: "other", actorId: "u1", assignmentAvailable: true, sources: {changes: {state: "available"}, incidents: {state: "available"}}, records: []});
  const counts = await readNeedsYou(identity, new AbortController().signal, NOW);
  expect(counts).toEqual({items: []});
});

it("reads nothing without workspace read access", async () => {
  const counts = await readNeedsYou({...identity, capabilities: []} as VerifiedDesktopIdentity, new AbortController().signal, NOW);
  expect(counts).toEqual({items: []});
  expect(m.deploy).not.toHaveBeenCalled();
});

it("only counts failures from the last day and recognises running runs", () => {
  expect(recentFailedRuns([run("old", {conclusion: "failure", createdAt: "2029-12-30T00:00:00Z"})], NOW)).toEqual([]);
  expect(isRunningRun({status: "in_progress", conclusion: null})).toBe(true);
  expect(isRunningRun({status: "completed", conclusion: "success"})).toBe(false);
});

it("keeps needs-you counts on the tabs and bell, not repeated in the menu", () => {
  render(createElement(Sidebar, {identity, open: true, onOpenSettings: vi.fn(), onOpenDocs: vi.fn()}));
  expect(screen.queryByRole("button", {name: /waiting on you|assigned to you|failed deploy/})).toBeNull();
  expect(screen.queryByRole("button", {name: "Deployments"})).toBeNull();
});

it("shows no badge when a count is unknown or zero", () => {
  expect(needsYouBadges("deployment-requests", {items: []})).toEqual([]);
  expect(needsYouBadges("tickets", {tickets: 0, items: []})).toEqual([]);
  render(createElement(Sidebar, {activeView: "agent", onNavigate: vi.fn(), identity, open: true, needsYou: {items: []}}));
  expect(screen.queryByRole("button", {name: /waiting on you|assigned to you|failed run/})).toBeNull();
  cleanup();
  render(createElement(TopBar, {activeView: "agent", identity, onNavigate: vi.fn(), needsYou: {items: []}}));
  expect(screen.queryByLabelText(/Needs you|Nothing needs you/)).toBeNull();
});

it("shows each count on its tab, announced, and a bell with the total in the top bar", () => {
  const onNavigate = vi.fn();
  render(createElement(TopBar, {activeView: "agent", identity, onNavigate, needsYou: {approvals: 1, tickets: 2, items: []}}));
  const tabs = within(screen.getByRole("navigation", {name: "Workspace sections"}));
  const deployments = tabs.getByRole("button", {name: /^Deployments/});
  expect(deployments.textContent).toContain("1 approval waiting on you");
  expect(deployments.getAttribute("title")).toContain("1 approval waiting on you");
  expect(tabs.getByRole("button", {name: /^Tickets/}).textContent).toContain("2 open tickets assigned to you");
  expect(tabs.getByRole("button", {name: /^Agent$/})).toBeTruthy();
  expect(screen.getByLabelText("Needs you: 3 items")).toBeTruthy();
  fireEvent.click(deployments);
  expect(onNavigate).toHaveBeenLastCalledWith("deployment-requests");
});

it("says plainly when nothing needs you", () => {
  render(createElement(TopBar, {activeView: "agent", identity, onNavigate: vi.fn(), needsYou: {approvals: 0, failedRuns: 0, tickets: 0, items: []}}));
  const bell = screen.getByLabelText("Nothing needs you");
  bell.closest("details")!.open = true;
  expect(screen.getByText(/Nothing is waiting on you/)).toBeTruthy();
});

it("remembers a tab per device and ignores unknown or unreadable values", () => {
  expect(readRememberedTab("k", ["a", "b"], "a")).toBe("a");
  writeRememberedTab("k", "b");
  expect(readRememberedTab("k", ["a", "b"], "a")).toBe("b");
  writeRememberedTab("k", "zzz");
  expect(readRememberedTab("k", ["a", "b"], "a")).toBe("a");
  const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
  expect(readRememberedTab("k", ["a", "b"], "a")).toBe("a");
  get.mockRestore();
});

it("hands a navigation hint only to its own view, once", () => {
  setNavigationIntent({view: "tickets", filter: "assigned_to_me"});
  expect(takeNavigationIntent("deployment-requests")).toBeNull();
  expect(takeNavigationIntent("tickets")).toEqual({view: "tickets", filter: "assigned_to_me"});
  expect(takeNavigationIntent("tickets")).toBeNull();
});

it("opens exactly what the bell points at, most urgent first", () => {
  const onNavigate = vi.fn(), onOpenNeedsYou = vi.fn();
  render(createElement(TopBar, {activeView: "agent", identity, onNavigate, onOpenNeedsYou, needsYou: {approvals: 2, failedRuns: 1, items: []}}));
  const bell = screen.getByLabelText("Needs you: 3 items");
  expect(bell.getAttribute("data-tone")).toBe("red");
  const details = bell.closest("details")!;
  details.open = true;
  const items = within(screen.getByRole("group", {name: "Needs you"})).getAllByRole("button");
  expect(items.map(item => item.textContent)).toEqual(["1 failed deploy in the last dayOpen", "2 approvals waiting on youOpen"]);
  fireEvent.click(items[0]);
  expect(onOpenNeedsYou).toHaveBeenLastCalledWith({view: "deployment-requests", filter: "failed_runs"});
  expect(details.open).toBe(false);
  expect(onNavigate).not.toHaveBeenCalled();
});

it("lists what needs you at the top of Deployments with one action each", async () => {
  const {NeedsYouPanel} = await import("../../../desktop/src/components/deploy/NeedsYouPanel");
  const onOpenRun = vi.fn(), onReviewApprovals = vi.fn();
  const executions = [run("r1", {conclusion: "failure"}), run("r2", {repositoryFullName: "acme/api"})] as never;
  render(createElement(NeedsYouPanel, {executions, approvals: 1, approvalTitles: ["Approve a deploy of acme/app"], onOpenRun, onReviewApprovals, now: NOW}));
  expect(screen.getByRole("heading", {name: /Needs you/}).textContent).toContain("2");
  expect(screen.getByText("Deploy of acme/app@main failed")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", {name: "Open failed run"}));
  expect(onOpenRun).toHaveBeenCalledWith("r1");
  fireEvent.click(screen.getByRole("button", {name: "Review approval"}));
  expect(onReviewApprovals).toHaveBeenCalled();
});

it("shows nothing at the top of Deployments when nothing needs you", async () => {
  const {NeedsYouPanel} = await import("../../../desktop/src/components/deploy/NeedsYouPanel");
  const {container} = render(createElement(NeedsYouPanel, {executions: [run("r1")] as never, approvals: 0, onOpenRun: vi.fn(), now: NOW}));
  expect(container.innerHTML).toBe("");
});

it("counts V19 Watch services whose live release is unhealthy, keyed by release so a new bad release alerts again", async () => {
  const service = {serviceId: "svc1", service: "Checkout", environment: "Production", repositoryFullName: "acme/app", verdict: "failing", reasons: ["3 of 4 check runs failed"],
    release: {executionId: "e9", commitSha: "abcdef1234567890", liveSince: "2030-01-02T11:00:00Z"}, previous: {commitSha: "1234567aaaa"}, outcome: null, checkedAt: "2030-01-02T12:00:00Z"};
  m.watch.mockResolvedValue({ok: true, data: {services: [service]}});
  const counts = await readNeedsYou(identity, new AbortController().signal, NOW);
  expect(counts.watch).toBe(1);
  expect(counts.watchServices).toEqual([service]);
  expect(counts.items.find(item => item.kind === "watch")).toEqual({id: "watch:svc1:e9", kind: "watch", title: "Checkout in Production is failing", since: "2030-01-02T11:00:00Z", detail: "3 of 4 check runs failed",
    facts: [{label: "Repository", value: "acme/app"}, {label: "Live commit", value: "abcdef123456", mono: true}]});
  // Most urgent first on the Deployments tab: the unhealthy release before failed deploys.
  expect(needsYouBadges("deployment-requests", counts).map(badge => badge.key)).toEqual(["watch", "failed", "approvals"]);
  m.watch.mockResolvedValue({ok: false, error: "watch_unavailable"});
  expect((await readNeedsYou(identity, new AbortController().signal, NOW)).watch).toBeUndefined();
});

it("lists guarded production the guard holds until something is set up, for owners and admins only", async () => {
  const rules = (onCall: string) => [{rule: "watched", status: "met", why: "", fix: null}, {rule: "proven_below", status: "not_applicable", why: "", fix: null}, {rule: "no_fire", status: "broken", why: "fire", fix: null}, {rule: "someone_on_call", status: onCall, why: "No on-call rotation has anyone on it.", fix: "Set up a rotation."}];
  m.guard.mockResolvedValue({ok: true, data: {environments: [
    {environmentId: "p1", name: "Production", on: true, soakMinutes: 30, report: {verdict: "blocked", rules: rules("broken")}},
    {environmentId: "p2", name: "EU", on: true, soakMinutes: 30, report: {verdict: "blocked", rules: rules("met")}},
  ]}});
  const counts = await readNeedsYou(identity, new AbortController().signal, NOW);
  expect(counts.guard).toBe(1);
  expect(counts.items.find(item => item.kind === "guard")).toEqual({id: "guard:p1:someone_on_call", kind: "guard", title: "Production guard is holding every deploy to Production", detail: "No on-call rotation has anyone on it.",
    facts: [{label: "Environment", value: "Production"}, {label: "To fix", value: "Set up a rotation."}]});
  expect(needsYouBadges("deployment-requests", counts).map(badge => badge.key)).toContain("guard");
  m.guard.mockClear();
  const operator = {...identity, role: "operator"} as VerifiedDesktopIdentity;
  const theirs = await readNeedsYou(operator, new AbortController().signal, NOW);
  expect(theirs.guard).toBeUndefined();
  expect(m.guard).not.toHaveBeenCalled();
});

it("says when a critical or high page would reach nobody in the next 14 days, for owners and admins only", async () => {
  const gap = (kind: string, from: string, until: string) => ({kind, from, until, lateMinutes: kind === "late" ? 15 : null, formerMemberIds: []});
  const coverage = {days: 14, from: "2030-01-02T12:00:00Z", until: "2030-01-16T12:00:00Z", clear: false, line: "In the next 14 days, a critical or high page would reach nobody for 24 h.",
    bySeverity: [{severities: ["critical", "high"], policyName: "Default", nobodyHours: 24, lateHours: 2, gaps: [gap("late", "2030-01-02T13:00:00Z", "2030-01-02T15:00:00Z"), gap("nobody", "2030-01-04T12:00:00Z", "2030-01-05T12:00:00Z")]}]};
  m.onCall.mockResolvedValue({ok: true, data: {myPages: [], coverage}});
  const counts = await readNeedsYou(identity, new AbortController().signal, NOW);
  expect(counts.coverage).toBe(1);
  expect(counts.items.find(item => item.kind === "coverage")).toMatchObject({id: "coverage:nobody:2030-01-04T12:00:00Z:1", title: "A critical or high page would reach nobody in 2 days", detail: coverage.line});
  expect(needsYouBadges("tickets", counts).map(badge => badge.key)).toContain("coverage");
  const operator = {...identity, role: "operator"} as VerifiedDesktopIdentity;
  expect((await readNeedsYou(operator, new AbortController().signal, NOW)).coverage).toBeUndefined();
  m.onCall.mockResolvedValue({ok: true, data: {myPages: [], coverage: null}});
  expect((await readNeedsYou(identity, new AbortController().signal, NOW)).coverage).toBeUndefined();
  m.onCall.mockResolvedValue({ok: true, data: {myPages: [], coverage: {...coverage, bySeverity: [{...coverage.bySeverity[0], gaps: [gap("late", "2030-01-02T13:00:00Z", "2030-01-02T15:00:00Z")]}]}}});
  expect((await readNeedsYou(identity, new AbortController().signal, NOW)).coverage).toBe(0);
});
