// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  ticket: vi.fn(async (): Promise<unknown> => null),
  update: vi.fn(async (_a?: unknown) => ({ count: 1 })),
  runs: vi.fn(async (): Promise<unknown[]> => []),
  standard: vi.fn(async (): Promise<unknown> => null),
  slotMove: vi.fn(async (_a?: unknown) => ({ count: 1 })),
  slotCreate: vi.fn(async (_a?: unknown) => ({ id: "s2" })),
  audit: vi.fn(async (_r?: unknown, _e?: unknown) => true),
  ask: vi.fn(async (_t?: unknown, _o?: unknown) => ({ sent: 1, failed: 0 })),
}));
vi.mock("server-only", () => ({}));
vi.mock("resend", () => ({ Resend: vi.fn() }));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => { void fn(); } }));
vi.mock("@/lib/db", () => ({ prisma: {
  v19ChangeTicket: { findFirst: m.ticket, findMany: async () => [], updateMany: m.update, update: async () => ({}) },
  deploymentExecution: { findMany: m.runs },
  deploymentIncident: { findMany: async () => [] },
  environment: { findFirst: async () => ({ id: "prod", name: "Production", slug: "prod", tier: "prod", changeWindowRuleJson: null }) },
  deploySlot: { findMany: async () => [], updateMany: m.slotMove, create: m.slotCreate },
  v19StandardChange: { findFirst: m.standard },
  orgMembership: { findMany: async () => [] },
  user: { findMany: async () => [] },
} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/releaseops/releaseEmailNotificationsServer", () => ({ emailTicketApprovalRequest: m.ask, emailTicketDecision: async () => true }));
import { rescheduleOutcome, rescheduleRefusal } from "../ticketKernel";
import { rescheduleHeadline, rescheduledText, type ReschedulePreview } from "../ticketPresentation";
import { renderTicketApprovalEmail } from "@/lib/releaseops/releaseEmailNotifications";
import { rescheduleTicket } from "../ticketHttp";

const H = 3_600_000;
const at = (h: number) => new Date(Date.now() + h * H);
const row = (over: Record<string, unknown> = {}) => ({
  id: "t1", organizationId: "o", number: 12, title: "Rotate keys", summary: null, environmentId: "prod", environmentSlug: "prod", windowStart: at(24), windowEnd: at(26),
  repositoryFullName: null, commitSha: null, rollbackPlan: "Redeploy the last release", testPlan: null, risk: "medium", riskReasons: [], requiredApprovals: 1, requestedBy: "req",
  state: "approved", approvals: [{ userId: "ap", at: new Date().toISOString() }], changeType: "normal", emergencyReason: null, standardChangeId: null, closure: null, closedAt: null,
  deploySlotId: "s1", updatedAt: new Date(), createdAt: new Date(), review: null, ...over,
});
const me = { organizationId: "o", userId: "req", isAdmin: false };
const data = (o: { body: Record<string, unknown> }) => o.body.data as Record<string, unknown>;
beforeEach(() => { vi.clearAllMocks(); m.ticket.mockImplementation(async () => row()); m.runs.mockImplementation(async () => []); m.update.mockImplementation(async () => ({ count: 1 })); m.slotMove.mockImplementation(async () => ({ count: 1 })); });

describe("moving a ticket's window: rules", () => {
  const t = { state: "approved", requestedBy: "req", windowStart: new Date("2026-12-14T14:00:00Z"), windowEnd: new Date("2026-12-14T16:00:00Z") };
  const next = { windowStart: new Date("2026-12-15T14:00:00Z"), windowEnd: new Date("2026-12-15T16:00:00Z") };
  it("lets the requester or an admin move it before a deploy, and nobody else", () => {
    expect(rescheduleRefusal(t, "scheduled", next, { userId: "req", isAdmin: false })).toBeNull();
    expect(rescheduleRefusal(t, "window_open", next, { userId: "x", isAdmin: true })).toBeNull();
    expect(rescheduleRefusal(t, "scheduled", next, { userId: "x", isAdmin: false })).toBe("cannot_reschedule");
  });
  it("refuses once a deploy was made under it, after it closed, or for the same window", () => {
    expect(rescheduleRefusal(t, "deploying", next, { userId: "req", isAdmin: false })).toBe("deploy_started");
    expect(rescheduleRefusal(t, "in_review", next, { userId: "req", isAdmin: false })).toBe("deploy_started");
    expect(rescheduleRefusal(t, "closed", next, { userId: "req", isAdmin: false })).toBe("cannot_reschedule");
    expect(rescheduleRefusal({ ...t, state: "rejected" }, "rejected", next, { userId: "req", isAdmin: false })).toBe("cannot_reschedule");
    expect(rescheduleRefusal(t, "scheduled", t, { userId: "req", isAdmin: false })).toBe("window_unchanged");
  });
  it("keeps approvals only when the new window is inside the approved one", () => {
    const approvals = [{ userId: "ap", at: "2026-12-13T10:00:00Z" }];
    const inside = rescheduleOutcome({ ...t, approvals }, { windowStart: new Date("2026-12-14T14:30:00Z"), windowEnd: new Date("2026-12-14T15:30:00Z"), requiredApprovals: 1 });
    expect(inside).toEqual({ state: "approved", approvals, approvalsCleared: 0 });
    expect(rescheduleOutcome({ ...t, approvals }, { ...next, requiredApprovals: 1 })).toEqual({ state: "awaiting_approval", approvals: [], approvalsCleared: 1 });
    // Inside the window but the risk now asks for two: the one approval stays, and it waits for a second.
    expect(rescheduleOutcome({ ...t, approvals }, { windowStart: t.windowStart, windowEnd: new Date("2026-12-14T15:00:00Z"), requiredApprovals: 2 })).toEqual({ state: "awaiting_approval", approvals, approvalsCleared: 0 });
    // One minute later than approved is a different window.
    expect(rescheduleOutcome({ ...t, approvals }, { windowStart: t.windowStart, windowEnd: new Date("2026-12-14T16:01:00Z"), requiredApprovals: 1 }).approvalsCleared).toBe(1);
  });
});

describe("moving a ticket's window: words", () => {
  const p: ReschedulePreview = { key: "V19-12", state: "awaiting_approval", risk: "high", riskReasons: [], requiredApprovals: 2, changeType: "normal", approvalsKept: 0, approvalsCleared: 1, standardMisfit: [], conflicts: { freeze: null, outsideWindows: false, overlapping: [] } };
  it("says what happens to the approval before the move", () => {
    expect(rescheduleHeadline(p)).toBe("High risk. The approval given for the old window won't count: it will need 2 approvals again.");
    expect(rescheduleHeadline({ ...p, state: "approved", approvalsCleared: 0, approvalsKept: 1 })).toBe("High risk. The new window is inside the approved one, so it stays approved.");
    expect(rescheduleHeadline({ ...p, state: "approved", changeType: "standard", approvalsCleared: 0 })).toContain("still fits its standard change");
    expect(rescheduleHeadline({ ...p, approvalsCleared: 0, standardMisfit: ["x"], requiredApprovals: 1 })).toBe("High risk. It no longer fits its standard change, so it will need 1 approval.");
    expect(rescheduleHeadline({ ...p, conflicts: { freeze: "Year end", outsideWindows: false, overlapping: [] } })).toContain("overlaps a freeze (Year end)");
  });
  it("confirms the move and whether approvers were asked again", () => {
    expect(rescheduledText("V19-12", { state: "awaiting_approval", approvalsCleared: 1 }, "2026-12-15T14:00:00Z", "2026-12-15T16:00:00Z")).toMatch(/^Moved V19-12 to .*its slot on the deploy calendar moved with it\. It needs approval again, and the approvers were told\.$/);
    expect(rescheduledText("V19-12", { state: "approved", approvalsCleared: 0 }, "2026-12-15T14:00:00Z", "2026-12-15T16:00:00Z")).toContain("It is still approved.");
  });
  it("tells approvers the window moved", () => {
    const e = renderTicketApprovalEmail({ key: "V19-12", title: "Rotate keys", environmentName: "Production", windowStart: new Date("2026-12-15T14:00:00Z"), windowEnd: new Date("2026-12-15T16:00:00Z"), risk: "high", requiredApprovals: 2, approvalsSoFar: 0, emergencyReason: null, requesterName: "Ana", cockpitUrl: "https://visionxixlabs.com/control/tickets?ticket=V19-12" }, "moved");
    expect(e.subject).toBe("Window moved, approval needed: V19-12 in Production");
    expect(e.text).toContain("approvals given for the old one no longer count");
    expect(e.text).toContain("Window: Tue 15 Dec, 14:00 to 16:00 UTC.");
  });
});

describe("moving a ticket's window: saving", () => {
  it("moves an approved ticket to another day, clears its approval, moves the slot and asks approvers again", async () => {
    const out = await rescheduleTicket(me, { id: "t1", windowStart: at(48).toISOString(), windowEnd: at(50).toISOString() });
    expect(out.status).toBe(200);
    expect(data(out)).toMatchObject({ state: "awaiting_approval", approvalsCleared: 1, approvalsKept: 0, needsApprovalAgain: true });
    const saved = (m.update.mock.calls[0]![0] as { data: Record<string, unknown> }).data;
    expect(saved).toMatchObject({ state: "awaiting_approval", approvals: [], decidedBy: null });
    expect(m.slotMove).toHaveBeenCalledTimes(1);
    expect(m.slotCreate).not.toHaveBeenCalled();
    expect((m.audit.mock.calls[0]![1] as { kind: string }).kind).toBe("change_ticket.rescheduled");
    await Promise.resolve();
    expect(m.ask).toHaveBeenCalledWith(expect.objectContaining({ id: "t1", approvals: [] }), { moved: true });
  });
  it("keeps the approval when the window only gets shorter, and emails nobody", async () => {
    const t = row();
    m.ticket.mockImplementation(async () => t);
    const out = await rescheduleTicket(me, { id: "t1", windowStart: t.windowStart.toISOString(), windowEnd: new Date(t.windowEnd.getTime() - H).toISOString() });
    expect(data(out)).toMatchObject({ state: "approved", approvalsCleared: 0, approvalsKept: 1, needsApprovalAgain: false });
    expect(m.ask).not.toHaveBeenCalled();
  });
  it("only works it out when asked to preview", async () => {
    const out = await rescheduleTicket(me, { id: "t1", preview: true, windowStart: at(48).toISOString(), windowEnd: at(50).toISOString() });
    expect(data(out)).toMatchObject({ state: "awaiting_approval", approvalsCleared: 1 });
    expect(m.update).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
    expect(m.slotMove).not.toHaveBeenCalled();
  });
  it("refuses someone else, a window in the past, and a ticket with a deploy under it", async () => {
    expect((await rescheduleTicket({ ...me, userId: "x" }, { id: "t1", windowStart: at(48).toISOString(), windowEnd: at(50).toISOString() })).body.error).toBe("cannot_reschedule");
    expect((await rescheduleTicket(me, { id: "t1", windowStart: at(-5).toISOString(), windowEnd: at(-4).toISOString() })).body.error).toBe("window_in_past");
    m.runs.mockImplementation(async () => [{ id: "d1", environmentId: "prod", changeTicket: "V19-12", status: "in_progress", conclusion: null, createdAt: new Date(), completedAt: null }]);
    expect((await rescheduleTicket(me, { id: "t1", windowStart: at(48).toISOString(), windowEnd: at(50).toISOString() })).body.error).toBe("deploy_started");
    expect(m.update).not.toHaveBeenCalled();
  });
  it("keeps an emergency inside its six hours", async () => {
    m.ticket.mockImplementation(async () => row({ changeType: "emergency", emergencyReason: "Checkout is down", state: "awaiting_approval", approvals: [] }));
    expect((await rescheduleTicket(me, { id: "t1", windowStart: at(1).toISOString(), windowEnd: at(9).toISOString() })).body.error).toBe("emergency_window_too_long");
  });
  it("books a slot when the ticket had none, and says so when someone changed it first", async () => {
    m.ticket.mockImplementation(async () => row({ deploySlotId: null }));
    await rescheduleTicket(me, { id: "t1", windowStart: at(48).toISOString(), windowEnd: at(50).toISOString() });
    expect(m.slotCreate).toHaveBeenCalledTimes(1);
    m.update.mockImplementation(async () => ({ count: 0 }));
    expect((await rescheduleTicket(me, { id: "t1", windowStart: at(72).toISOString(), windowEnd: at(74).toISOString() })).body.error).toBe("ticket_changed");
  });
});
