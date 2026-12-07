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
