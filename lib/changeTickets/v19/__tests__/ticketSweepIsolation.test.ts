// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  open: vi.fn(async (_args?: unknown): Promise<unknown[]> => []),
  update: vi.fn(async (_args?: unknown) => ({ count: 1 })),
  executions: vi.fn(async (_args?: unknown): Promise<unknown[]> => []),
}));
vi.mock("server-only", () => ({}));
vi.mock("resend", () => ({ Resend: vi.fn() }));
vi.mock("@/lib/db", () => ({
  prisma: {
    v19ChangeTicket: {
      findMany: (a: { where: { changeType?: string; createdAt?: unknown } }) => (a.where.changeType === "emergency" || a.where.createdAt ? Promise.resolve([]) : m.open(a)),
      updateMany: m.update,
    },
    auditEvent: { findMany: async () => [] },
    deploymentExecution: { findMany: m.executions },
    deploymentIncident: { findMany: async () => [] },
  },
}));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: async () => true }));
import { sweepTickets, SWEEP_BUDGET_MS } from "../ticketHttp";

const H = 3_600_000;
const now = new Date("2026-12-20T12:00:00Z");
// Awaiting approval and the window has ended: the kernel closes it as not implemented.
const ticket = (id: string, organizationId = "o", number = 1) => ({
  id, organizationId, number, title: "Change", environmentId: "prod", changeType: "normal", state: "awaiting_approval",
  windowStart: new Date(now.getTime() - 3 * H), windowEnd: new Date(now.getTime() - H), closedAt: null, updatedAt: now, closure: null, review: null,
});
beforeEach(() => { vi.clearAllMocks(); m.update.mockImplementation(async () => ({ count: 1 })); m.open.mockImplementation(async () => []); });

it("reads the oldest and the newest open tickets, so stuck old tickets can't starve new ones", async () => {
  m.open.mockImplementation(async (a?: unknown) => {
    const dir = (a as { orderBy: { windowStart: string } }).orderBy.windowStart;
    return dir === "asc" ? [ticket("old", "o", 1), ticket("both", "o", 2)] : [ticket("new", "o", 3), ticket("both", "o", 2)];
  });
  expect(await sweepTickets(now, async () => true)).toEqual({ closed: 3, reminded: 0, nudged: 0, deferredWorkspaces: 0 });
  const orders = m.open.mock.calls.map((c) => (c[0] as { orderBy: { windowStart: string } }).orderBy.windowStart).sort();
  expect(orders).toEqual(["asc", "desc"]);
});

it("keeps closing a workspace's other tickets when one ticket's write throws", async () => {
  m.open.mockImplementation(async () => [ticket("a", "o", 1), ticket("b", "o", 2), ticket("c", "o", 3)]);
  m.update.mockImplementation(async (a?: unknown) => {
    if ((a as { where: { id: string } }).where.id === "b") throw new Error("deadlock");
    return { count: 1 };
  });
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  expect((await sweepTickets(now, async () => true)).closed).toBe(2);
  expect(m.update).toHaveBeenCalledTimes(3);
  errors.mockRestore();
});

it("stops starting workspaces at the time budget and counts the ones it left for the next hour", async () => {
  m.open.mockImplementation(async () => [ticket("a", "o1", 1), ticket("b", "o2", 1), ticket("c", "o3", 1)]);
  let t = 0;
  // Each workspace's deploy read takes half the budget.
  m.executions.mockImplementation(async () => { t += SWEEP_BUDGET_MS / 2; return []; });
  const r = await sweepTickets(now, async () => true, { clock: () => t });
  expect(r.closed).toBe(2);
  expect(r.deferredWorkspaces).toBe(1);
  expect(m.executions).toHaveBeenCalledTimes(2);
});
