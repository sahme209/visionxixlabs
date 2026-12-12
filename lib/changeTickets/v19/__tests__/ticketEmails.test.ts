// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  tickets: vi.fn(async (_a?: unknown): Promise<unknown[]> => []),
  ask: vi.fn(async (_t?: unknown, _o?: unknown) => ({ sent: 1, failed: 0 })),
  decision: vi.fn(async (_t?: unknown, _d?: unknown) => true),
  subs: vi.fn(async (): Promise<unknown[]> => []),
  members: vi.fn(async (): Promise<unknown[]> => []),
  member: vi.fn(async (): Promise<unknown> => ({ userId: "req" })),
  users: vi.fn(async (): Promise<unknown[]> => []),
  user: vi.fn(async (_a?: unknown): Promise<unknown> => ({ name: "Ana", email: "ana@acme.test" })),
  group: vi.fn(async (): Promise<unknown> => null),
  env: vi.fn(async (): Promise<unknown> => ({ name: "Production", slug: "prod", approverGroupId: null })),
  claim: vi.fn(async (_a?: unknown): Promise<unknown> => ({ id: "d1" })),
}));
vi.mock("server-only", () => ({}));
vi.mock("resend", () => ({ Resend: vi.fn() }));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => { void fn(); } }));
vi.mock("@/lib/db", () => ({ prisma: {
  v19ChangeTicket: { findMany: (a: { where: { createdAt?: unknown } }) => (a.where.createdAt ? m.tickets(a) : Promise.resolve([])) },
  auditEvent: { findMany: async () => [] },
  releaseEmailSubscription: { findMany: m.subs },
  orgMembership: { findMany: m.members, findFirst: m.member },
  user: { findMany: m.users, findFirst: m.user },
  releaseEmailDelivery: { create: m.claim, update: async () => ({}) },
  approverGroup: { findFirst: m.group },
  environment: { findFirst: m.env },
} }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: async () => true }));
import { renderTicketApprovalEmail, renderTicketDecisionEmail, utcWindowText } from "@/lib/releaseops/releaseEmailNotifications";
import { emailTicketApprovalRequest, emailTicketDecision } from "@/lib/releaseops/releaseEmailNotificationsServer";
import { NUDGE_LEAD_MS, NUDGE_MIN_AGE_MS, sweepTickets } from "../ticketHttp";

const H = 3_600_000;
const now = new Date("2026-12-14T12:00:00Z");
const ticket = (over: Record<string, unknown> = {}) => ({
  id: "t1", organizationId: "o", number: 12, title: "Rotate <keys>", environmentId: "prod", windowStart: new Date("2026-12-14T14:00:00Z"), windowEnd: new Date("2026-12-14T15:30:00Z"),
  risk: "high", requiredApprovals: 2, approvals: [] as unknown[], emergencyReason: null as string | null, requestedBy: "req", ...over,
});
const facts = { key: "V19-12", title: "Rotate <keys>", environmentName: "Production", windowStart: ticket().windowStart, windowEnd: ticket().windowEnd, risk: "high", requiredApprovals: 2, approvalsSoFar: 0, emergencyReason: null, requesterName: "Ana", cockpitUrl: "https://visionxixlabs.com/control/tickets?ticket=V19-12" };
beforeEach(() => { vi.clearAllMocks(); m.env.mockImplementation(async () => ({ name: "Production", slug: "prod", approverGroupId: null })); m.group.mockImplementation(async () => null); m.member.mockImplementation(async () => ({ userId: "req" })); });

describe("change ticket emails: words", () => {
  it("says the window in UTC, on one day or across two", () => {
    expect(utcWindowText(new Date("2026-12-14T14:00:00Z"), new Date("2026-12-14T15:30:00Z"))).toBe("Mon 14 Dec, 14:00 to 15:30 UTC");
    expect(utcWindowText(new Date("2026-12-14T23:00:00Z"), new Date("2026-12-15T01:00:00Z"))).toBe("Mon 14 Dec, 23:00 to Tue 15 Dec, 01:00 UTC");
  });
  it("asks for approval with the window, risk and how many are still needed", () => {
    const e = renderTicketApprovalEmail(facts);
    expect(e.subject).toBe("Approval needed: V19-12 in Production");
    expect(e.text).toContain("Window: Mon 14 Dec, 14:00 to 15:30 UTC. Risk: high. It needs 2 approvals.");
    expect(e.html).toContain("Rotate &lt;keys&gt;");
    expect(e.html).not.toContain("<keys>");
    expect(e.text).toContain("https://visionxixlabs.com/control/tickets?ticket=V19-12");
  });
  it("marks an emergency and says what is broken", () => {
    const e = renderTicketApprovalEmail({ ...facts, requiredApprovals: 1, emergencyReason: "Checkout is down" });
    expect(e.subject).toBe("Emergency change needs approval: V19-12 in Production");
    expect(e.text).toContain("What is broken: Checkout is down");
    expect(e.text).toContain("It needs 1 approval.");
  });
  it("words the follow-up as still waiting, counting approvals already given", () => {
    const e = renderTicketApprovalEmail({ ...facts, approvalsSoFar: 1 }, true);
    expect(e.subject).toBe("Still waiting for approval: V19-12 in Production");
    expect(e.text).toContain("still needs 1 approval,");
    expect(e.text).toContain("closes as not implemented");
  });
  it("tells the requester the decision, with the note, and never links to plain http", () => {
    const ok = renderTicketDecisionEmail({ ...facts, approved: true, deciderName: "Ben", note: null });
    expect(ok.subject).toBe("Approved: V19-12 in Production");
    expect(ok.text).toContain("Ben gave the last approval");
    expect(ok.text).toContain("You get this because you raised this change ticket.");
    const no = renderTicketDecisionEmail({ ...facts, cockpitUrl: "http://evil.test", approved: false, deciderName: "Ben", note: "Not during the sale" });
    expect(no.subject).toBe("Rejected: V19-12 in Production");
    expect(no.text).toContain("Their note: Not during the sale");
    expect(no.text).not.toContain("evil.test");
  });
});

describe("change ticket emails: who gets them", () => {
  const subscribe = (...ids: string[]) => m.subs.mockResolvedValueOnce(ids.map((userId) => ({ userId, environmentId: "", events: ["approval_requested"] })));
  it("mails subscribed owners and admins, never the requester, an operator or someone who already approved", async () => {
    subscribe("req", "admin1", "admin2", "op");
    m.members.mockResolvedValueOnce([{ userId: "req", role: "admin" }, { userId: "admin1", role: "admin" }, { userId: "admin2", role: "owner" }, { userId: "op", role: "operator" }]);
    m.users.mockResolvedValueOnce([{ id: "admin1", email: "a1@acme.test" }]);
    const send = vi.fn(async () => true);
    expect(await emailTicketApprovalRequest(ticket({ approvals: [{ userId: "admin2", at: "x", note: null }] }), { send })).toEqual({ sent: 1, failed: 0 });
    expect(m.users).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: { in: ["admin1"] } }) }));
    expect(send).toHaveBeenCalledWith("a1@acme.test", expect.objectContaining({ subject: "Approval needed: V19-12 in Production" }));
    expect(m.claim).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ deliveryKey: "approval_requested:t1" }) }));
  });
  it("uses the approver group when the environment has one, and sends nothing when it can't be read", async () => {
    m.env.mockImplementation(async () => ({ name: "Production", slug: "prod", approverGroupId: "g1" }));
    m.group.mockResolvedValueOnce({ memberUserIds: ["op"] });
    subscribe("admin1", "op");
    m.members.mockResolvedValueOnce([{ userId: "admin1", role: "admin" }, { userId: "op", role: "operator" }]);
    m.users.mockResolvedValueOnce([{ id: "op", email: "op@acme.test" }]);
    const send = vi.fn(async () => true);
    await emailTicketApprovalRequest(ticket(), { soon: true, send });
    expect(m.users).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: { in: ["op"] } }) }));
    expect(m.claim).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ deliveryKey: "approval_requested:t1:soon" }) }));
    m.group.mockResolvedValueOnce(null);
    expect(await emailTicketApprovalRequest(ticket(), { send })).toEqual({ sent: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("tells the requester the decision, unless they left or have no verified address", async () => {
    const send = vi.fn(async () => true);
    expect(await emailTicketDecision(ticket(), { approved: true, decidedBy: "admin1", note: null }, send)).toBe(true);
    expect(send).toHaveBeenCalledWith("ana@acme.test", expect.objectContaining({ subject: "Approved: V19-12 in Production" }));
    expect(m.user).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "req", emailVerifiedAt: { not: null } } }));
    m.member.mockResolvedValueOnce(null);
    expect(await emailTicketDecision(ticket(), { approved: false, decidedBy: "admin1", note: null }, send)).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("hourly follow-up for tickets still waiting", () => {
  it("looks only at waiting tickets whose window opens soon and that were raised a while ago", async () => {
    m.tickets.mockResolvedValueOnce([ticket()]);
    subscribe1();
    const out = await sweepTickets(now, async () => true, { nudgeSend: async () => true });
    expect(out.nudged).toBe(1);
    const where = (m.tickets.mock.calls[0][0] as { where: Record<string, unknown> }).where;
    expect(where).toMatchObject({ state: "awaiting_approval", windowStart: { lte: new Date(now.getTime() + NUDGE_LEAD_MS) }, windowEnd: { gt: now }, createdAt: { lt: new Date(now.getTime() - NUDGE_MIN_AGE_MS) } });
    expect(m.claim).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ deliveryKey: "approval_requested:t1:soon" }) }));
  });
  it("counts nothing when the delivery record says everyone already has it", async () => {
    m.tickets.mockResolvedValueOnce([ticket()]);
    subscribe1();
    m.claim.mockRejectedValueOnce(new Error("unique"));
    expect((await sweepTickets(now, async () => true, { nudgeSend: async () => true })).nudged).toBe(0);
  });
  function subscribe1() {
    m.subs.mockResolvedValueOnce([{ userId: "admin1", environmentId: "", events: ["approval_requested"] }]);
    m.members.mockResolvedValueOnce([{ userId: "admin1", role: "admin" }]);
    m.users.mockResolvedValueOnce([{ id: "admin1", email: "a1@acme.test" }]);
  }
});
