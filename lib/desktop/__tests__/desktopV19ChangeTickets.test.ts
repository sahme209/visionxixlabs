/** @vitest-environment jsdom */
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

const m = vi.hoisted(() => ({
  getChangeTickets: vi.fn(), changeTicketAction: vi.fn(), getChangeSlots: vi.fn(), previewChangeTicket: vi.fn(),
}));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: m }));
import { V19ChangeTickets } from "../../../desktop/src/components/V19ChangeTickets";

const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const ticket = (over: Record<string, unknown>) => ({
  id: String(over.key), key: "V19-1", title: "Ship", summary: null, state: "approved", risk: "low", riskReasons: [],
  environmentId: "env_prod", environmentName: "Production", environmentSlug: "prod", windowStart: at(-10), windowEnd: at(50),
  repositoryFullName: null, commitSha: null, rollbackPlan: null, testPlan: null, requiredApprovals: 1,
  requestedBy: { id: "me", name: "Me" }, approvals: [{ userId: "bob", name: "Bob", at: at(-30) }], decidedBy: null, decisionNote: null, createdAt: at(-60),
  progress: { phase: "window_open" }, canDecide: false, canCancel: true, ...over,
});
const list = (tickets: unknown[]) => ({ ok: true, data: { now: at(0), me: "me", environments: [{ id: "env_prod", name: "Production", slug: "prod", production: true, requiresV19Ticket: true }], tickets, needsYou: tickets.filter((t) => (t as { canDecide: boolean }).canDecide).length } });

beforeEach(() => {
  vi.clearAllMocks();
  m.getChangeSlots.mockResolvedValue({ ok: true, data: { environment: { id: "env_prod", name: "Production" }, slots: [{ start: at(180), end: at(240), failureNote: null }], quietest: null, ruleUnreadable: false, historyDeploys: 12 } });
  m.previewChangeTicket.mockResolvedValue({ ok: true, data: { risk: "medium", riskReasons: ["Goes to a production environment."], requiredApprovals: 1, conflicts: { freeze: null, outsideWindows: false, overlapping: [] } } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("shows tickets in lanes, decisions first, with a track and the time that matters", async () => {
  m.getChangeTickets.mockResolvedValue(list([
    ticket({ key: "V19-1", progress: { phase: "scheduled" }, windowStart: at(120), windowEnd: at(180) }),
    ticket({ key: "V19-2", state: "awaiting_approval", requestedBy: { id: "carol", name: "Carol" }, approvals: [], canDecide: true, canCancel: false, progress: { phase: "awaiting_approval" }, windowStart: at(60), windowEnd: at(120) }),
    ticket({ key: "V19-3" }),
  ]));
  render(createElement(V19ChangeTickets, { active: true }));
  await act(async () => {});
  const lanes = screen.getAllByRole("list").map((l) => l.getAttribute("aria-label"));
  expect(lanes).toEqual(["Needs your decision", "Happening now", "Coming up"]);
  const decide = within(screen.getByRole("list", { name: "Needs your decision" }));
  expect(decide.getByRole("button", { name: "Approve" }).className).toContain("btn-primary");
  expect(screen.getByText("Window opens in 2 h")).toBeTruthy();
  expect(screen.getAllByText(/Raised, Approved done; now Window open/).length).toBeGreaterThan(0);
});

it("offers Deploy under it to the requester in an open window and hands the ticket over", async () => {
  m.getChangeTickets.mockResolvedValue(list([ticket({ key: "V19-3" })]));
  const onDeployUnder = vi.fn();
  render(createElement(V19ChangeTickets, { active: true, onDeployUnder }));
  await act(async () => {});
  expect(screen.getByText(/^Deploy under V19-3 before /)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Deploy under it" }));
  expect(onDeployUnder).toHaveBeenCalledWith(expect.objectContaining({ key: "V19-3" }));
});

it("never offers Deploy under it to someone who approved the ticket", async () => {
  m.getChangeTickets.mockResolvedValue(list([ticket({ key: "V19-3", requestedBy: { id: "carol", name: "Carol" }, approvals: [{ userId: "me", name: "Me", at: at(-20) }], canCancel: false })]));
  render(createElement(V19ChangeTickets, { active: true, onDeployUnder: vi.fn() }));
  await act(async () => {});
  expect(screen.queryByRole("button", { name: "Deploy under it" })).toBeNull();
  expect(screen.getByText("You approved it, so someone else deploys under it.")).toBeTruthy();
});

it("says what an approval did right away", async () => {
  m.getChangeTickets.mockResolvedValue(list([ticket({ key: "V19-2", state: "awaiting_approval", requestedBy: { id: "carol", name: "Carol" }, approvals: [], canDecide: true, canCancel: false, progress: { phase: "awaiting_approval" } })]));
  m.changeTicketAction.mockResolvedValue({ ok: true, data: { state: "approved" } });
  render(createElement(V19ChangeTickets, { active: true }));
  await act(async () => {});
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Approve" })); });
  expect(screen.getByRole("status").textContent).toBe("Approved V19-2. It can be deployed in its window.");
});

it("shows free slots at once and the risk as you type, without saving anything", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  m.getChangeTickets.mockResolvedValue(list([]));
  render(createElement(V19ChangeTickets, { active: true }));
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "New change ticket" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  expect(m.getChangeSlots).toHaveBeenCalledWith("env_prod", 60);
  expect(screen.getByText(/judged from 12 deploys/)).toBeTruthy();
  expect(m.previewChangeTicket).toHaveBeenCalledWith(expect.objectContaining({ environmentId: "env_prod" }));
  const preview = within(screen.getByRole("complementary", { name: "Risk as typed" }));
  expect(preview.getByText("Medium risk")).toBeTruthy();
  expect(preview.getByText("Goes to a production environment.")).toBeTruthy();
  expect(m.changeTicketAction).not.toHaveBeenCalled();
});

it("refreshes on its own while shown", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  m.getChangeTickets.mockResolvedValue(list([]));
  render(createElement(V19ChangeTickets, { active: true }));
  await act(async () => {});
  expect(m.getChangeTickets).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(m.getChangeTickets).toHaveBeenCalledTimes(2);
});

it("keeps a deploy-under-ticket target until Deploy is on screen to take it, once", async () => {
  const { openDeployForChange, takePendingDeployChange } = await import("../../../desktop/src/lib/deploymentEvents");
  openDeployForChange({ requestId: "", requestTitle: "Ship", environment: "env_prod", changeTicket: "V19-3" });
  expect(takePendingDeployChange()).toEqual({ requestId: "", requestTitle: "Ship", environment: "env_prod", changeTicket: "V19-3" });
  expect(takePendingDeployChange()).toBeNull();
});

it("puts an emergency waiting on you first, badged, and lets another approver write its review", async () => {
  m.getChangeTickets.mockResolvedValue(list([
    ticket({ key: "V19-4", state: "awaiting_approval", requestedBy: { id: "carol", name: "Carol" }, approvals: [], canDecide: true, canCancel: false, progress: { phase: "awaiting_approval" }, windowStart: at(30), windowEnd: at(90) }),
    ticket({ key: "V19-5", changeType: "emergency", emergencyReason: "Checkout is down", state: "awaiting_approval", requestedBy: { id: "carol", name: "Carol" }, approvals: [], canDecide: true, canCancel: false, progress: { phase: "awaiting_approval" }, windowStart: at(60), windowEnd: at(120) }),
    ticket({ key: "V19-6", changeType: "emergency", state: "closed", requestedBy: { id: "carol", name: "Carol" }, approvals: [{ userId: "bob", name: "Bob", at: at(-300) }], canCancel: false, canReview: true, reviewDueAt: at(60 * 48),
      progress: { phase: "closed", closure: { outcome: "successful", closedAt: at(-60), deploymentId: "d1", incidentIds: [], summary: "Deployed." } } }),
  ]));
  m.changeTicketAction.mockResolvedValue({ ok: true, data: { reviewed: true } });
  render(createElement(V19ChangeTickets, { active: true }));
  await act(async () => {});
  const decide = screen.getByRole("list", { name: "Needs your decision" });
  const rows = within(decide).getAllByRole("listitem");
  expect(rows[0].textContent).toContain("V19-5");
  expect(rows[0].textContent).toContain("Emergency");
  expect(within(decide).getByText("Review due in 2 d")).toBeTruthy();
  const owed = rows.find((r) => r.textContent?.includes("V19-6"))!;
  fireEvent.click(within(owed).getByRole("button", { name: "Write review" }));
  fireEvent.click(within(owed).getByRole("button", { name: "Save review" }));
  expect(m.changeTicketAction).not.toHaveBeenCalled();
  fireEvent.change(within(owed).getByRole("textbox"), { target: { value: "Missing index; added a CI check." } });
  await act(async () => { fireEvent.click(within(owed).getByRole("button", { name: "Save review" })); });
  expect(m.changeTicketAction).toHaveBeenCalledWith({ action: "review", id: "V19-6", note: "Missing index; added a CI check." });
  expect(screen.getByRole("status").textContent).toBe("Saved the review of V19-6.");
});

it("raises a standard change pre-approved when it fits, and an emergency with its reason", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const data = list([]).data as Record<string, unknown>;
  m.getChangeTickets.mockResolvedValue({ ok: true, data: { ...data, standardChanges: [{ id: "sc1", name: "Rotate TLS certificate", description: null, environmentId: "env_prod", environmentName: "Production", repositoryFullName: "acme/edge", maxMinutes: 60, rollbackPlan: "Restore the old certificate", state: "active", proposedBy: "Ann", approvedBy: "Bob", canApprove: false, canRetire: false }] } });
  m.previewChangeTicket.mockResolvedValue({ ok: true, data: { risk: "medium", riskReasons: ["Pre-approved as the standard change \"Rotate TLS certificate\"."], requiredApprovals: 1, changeType: "standard", preApproved: true, standardMisfit: [], conflicts: { freeze: null, outsideWindows: false, overlapping: [] } } });
  m.changeTicketAction.mockResolvedValue({ ok: true, data: { key: "V19-7", risk: "medium", riskReasons: [], preApproved: true, changeType: "standard", standardMisfit: [] } });
  render(createElement(V19ChangeTickets, { active: true }));
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "New change ticket" }));
  fireEvent.click(screen.getByRole("radio", { name: "Standard" }));
  expect((screen.getByRole("textbox", { name: "Repository (optional)" }) as HTMLInputElement).value).toBe("acme/edge");
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  expect(m.previewChangeTicket).toHaveBeenLastCalledWith(expect.objectContaining({ changeType: "standard", standardChangeId: "sc1", repositoryFullName: "acme/edge" }));
  expect(screen.getByText(/^Pre-approved: no approver needed/)).toBeTruthy();
  fireEvent.change(screen.getByRole("textbox", { name: "What changes" }), { target: { value: "Rotate edge cert" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Raise, pre-approved" })); });
  expect(m.changeTicketAction).toHaveBeenCalledWith(expect.objectContaining({ action: "create", changeType: "standard", standardChangeId: "sc1" }));
  expect(screen.getByRole("status").textContent).toContain("pre-approved as a standard change");
});

it("won't raise an emergency without saying what is broken", async () => {
  m.getChangeTickets.mockResolvedValue(list([]));
  render(createElement(V19ChangeTickets, { active: true }));
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "New change ticket" }));
  expect((screen.getByRole("radio", { name: "Standard" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("radio", { name: "Emergency" }));
  fireEvent.change(screen.getByRole("textbox", { name: "What changes" }), { target: { value: "Hotfix" } });
  const form = screen.getByRole("form", { name: "New change ticket" });
  await act(async () => { fireEvent.submit(form); });
  expect(m.changeTicketAction).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toMatch(/^Say what is broken/);
  fireEvent.change(screen.getByRole("textbox", { name: /What is broken/ }), { target: { value: "Checkout is down" } });
  m.changeTicketAction.mockResolvedValue({ ok: true, data: { key: "V19-8", risk: "high", riskReasons: [], changeType: "emergency", preApproved: false, standardMisfit: [] } });
  await act(async () => { fireEvent.submit(form); });
  expect(m.changeTicketAction).toHaveBeenCalledWith(expect.objectContaining({ changeType: "emergency", emergencyReason: "Checkout is down" }));
  expect(screen.getByRole("status").textContent).toContain("waits for one approver");
});
