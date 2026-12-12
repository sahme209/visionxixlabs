// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  tickets: vi.fn(async (_args?: unknown): Promise<unknown[]> => []),
  audits: vi.fn(async (_args?: unknown): Promise<unknown[]> => []),
  users: vi.fn(async (_args?: unknown): Promise<unknown[]> => []),
  admins: vi.fn(async (_args?: unknown): Promise<unknown[]> => [{ userId: "admin1" }, { userId: "req" }]),
  append: vi.fn(async (_repo?: unknown, _input?: unknown) => true),
  executions: vi.fn(async (_args?: unknown): Promise<unknown[]> => []),
}));
vi.mock("server-only", () => ({}));
vi.mock("resend", () => ({ Resend: vi.fn() }));
vi.mock("@/lib/db", () => ({
  prisma: {
    v19ChangeTicket: { findMany: (a: { where: { changeType?: string } }) => (a.where.changeType === "emergency" ? m.tickets(a) : Promise.resolve([])) },
    auditEvent: { findMany: m.audits },
    deploymentExecution: { findMany: m.executions },
    deploymentIncident: { findMany: async () => [] },
    environment: { findFirst: async () => ({ approverGroupId: null }) },
    approverGroup: { findFirst: async () => null },
    orgMembership: { findMany: m.admins },
    user: { findMany: m.users },
  },
}));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.append }));
import { sweepTickets } from "../ticketHttp";

const H = 3_600_000;
const now = new Date("2026-12-20T12:00:00Z");
const deployed = new Date(now.getTime() - 4 * 24 * H);
const ticket = (over: Record<string, unknown> = {}) => ({
  id: "t1", organizationId: "o", number: 7, title: "Hotfix checkout", environmentId: "prod", changeType: "emergency", emergencyReason: "Payments down",
  requestedBy: "req", review: null, state: "closed", windowStart: new Date(deployed.getTime() - H), windowEnd: new Date(deployed.getTime() + H),
  closedAt: new Date(deployed.getTime() + 24 * H), approvals: [], updatedAt: now,
  closure: { outcome: "successful", closedAt: new Date(deployed.getTime() + 24 * H).toISOString(), deploymentId: "d1", incidentIds: [], summary: "ok" },
  ...over,
});
beforeEach(() => vi.clearAllMocks());

it("reminds the requester and who can write it once, recording before sending", async () => {
  m.tickets.mockResolvedValueOnce([ticket()]);
  m.users.mockResolvedValueOnce([{ id: "req", email: "req@acme.test" }, { id: "admin1", email: "admin@acme.test" }]);
  const send = vi.fn(async () => true);
  expect(await sweepTickets(now, send)).toEqual({ closed: 0, reminded: 1, nudged: 0, deferredWorkspaces: 0 });
  expect(m.users).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: { in: ["req", "admin1"] } }) }));
  expect(m.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "change_ticket.review_reminded", subjectId: "t1" }));
  expect(m.append.mock.invocationCallOrder[0]).toBeLessThan((send.mock.invocationCallOrder as number[])[0]);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledWith("req@acme.test", expect.objectContaining({ text: expect.stringContaining("You can't review your own change") }));
  expect(send).toHaveBeenCalledWith("admin@acme.test", expect.objectContaining({ text: expect.stringContaining("You can write it") }));
});

it("never sends twice, never before the due date, never once reviewed", async () => {
  const send = vi.fn(async () => true);
  m.tickets.mockResolvedValueOnce([ticket()]);
  m.audits.mockResolvedValueOnce([{ subjectId: "t1" }]);
  expect((await sweepTickets(now, send)).reminded).toBe(0);
  const recent = new Date(now.getTime() - 2 * 24 * H);
  m.tickets.mockResolvedValueOnce([ticket({ closure: { outcome: "successful", closedAt: new Date(recent.getTime() + 24 * H).toISOString(), deploymentId: "d1", incidentIds: [], summary: "ok" }, windowStart: recent })]);
  expect((await sweepTickets(now, send)).reminded).toBe(0);
  m.tickets.mockResolvedValueOnce([ticket({ review: { userId: "admin1", at: now.toISOString(), note: "done" } })]);
  expect((await sweepTickets(now, send)).reminded).toBe(0);
  expect(send).not.toHaveBeenCalled();
});

it("sends nothing when the reminder can't be recorded, and never fails the sweep", async () => {
  const send = vi.fn(async () => true);
  m.tickets.mockResolvedValueOnce([ticket()]);
  m.users.mockResolvedValueOnce([{ id: "req", email: "req@acme.test" }]);
  m.append.mockResolvedValueOnce(false);
  expect(await sweepTickets(now, send)).toEqual({ closed: 0, reminded: 0, nudged: 0, deferredWorkspaces: 0 });
  expect(send).not.toHaveBeenCalled();
  m.tickets.mockRejectedValueOnce(Object.assign(new Error("relation does not exist"), { code: "P2022" }));
  expect(await sweepTickets(now, send)).toEqual({ closed: 0, reminded: 0, nudged: 0, deferredWorkspaces: 0 });
});

it("still reminds other workspaces when one workspace's deploys can't be read", async () => {
  const send = vi.fn(async () => true);
  m.tickets.mockResolvedValueOnce([ticket({ id: "tA", organizationId: "broken" }), ticket({ id: "tB", organizationId: "o" })]);
  m.executions.mockImplementation(async (a?: unknown) => {
    if ((a as { where: { organizationId: string } }).where.organizationId === "broken") throw new Error("db down");
    return [];
  });
  m.users.mockResolvedValue([{ id: "req", email: "req@acme.test" }]);
  expect((await sweepTickets(now, send)).reminded).toBe(1);
  expect(m.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ subjectId: "tB" }));
  m.executions.mockImplementation(async () => []);
  m.users.mockReset();
  m.users.mockImplementation(async () => []);
});

it("still reminds about other tickets when one ticket's reviewers can't be read", async () => {
  const send = vi.fn(async () => true);
  m.tickets.mockResolvedValueOnce([ticket({ id: "tA" }), ticket({ id: "tB", number: 8 })]);
  m.users.mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce([{ id: "req", email: "req@acme.test" }]);
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  expect((await sweepTickets(now, send)).reminded).toBe(1);
  expect(m.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ subjectId: "tB" }));
  errors.mockRestore();
});
