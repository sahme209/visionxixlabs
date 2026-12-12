import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  flows: vi.fn(async (): Promise<unknown[]> => []),
  moveFlow: vi.fn(async (_args?: unknown) => ({ count: 1 })),
  transaction: vi.fn(async (_fn?: unknown): Promise<unknown> => "run_1"),
  staleTasks: vi.fn(async (): Promise<unknown[]> => []),
  lateRuns: vi.fn(async (): Promise<unknown[]> => []),
  markRun: vi.fn(async (_args?: unknown) => ({ count: 0 })),
  findRun: vi.fn(async (): Promise<unknown> => null),
  updateTask: vi.fn(async () => ({ count: 0 })),
}));
vi.mock("server-only", () => ({}));
vi.mock("resend", () => ({ Resend: class {} }));
vi.mock("@/lib/secrets/secretsStore", () => ({ secretsForWorkload: vi.fn() }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: vi.fn(async () => true) }));
vi.mock("@/lib/db", () => ({ prisma: {
  batchFlow: { findMany: db.flows, updateMany: db.moveFlow, findFirst: vi.fn(async () => null) },
  batchTaskRun: { findMany: db.staleTasks, updateMany: db.updateTask },
  batchRun: { findMany: db.lateRuns, updateMany: db.markRun, findFirst: db.findRun },
  $transaction: db.transaction,
} }));

import { sweepBatch, tickSchedules } from "../batchStore";

const definition = { name: "nightly", serverId: "srv_1", schedule: "0 2 * * *", image: "python:3.12-slim", slaMinutes: 90, tasks: [{ name: "a", command: "true" }] };
const now = new Date("2027-01-02T03:00:00Z");
const due = new Date("2027-01-02T02:00:00Z");
const flow = (id: string) => ({ id, organizationId: "o", version: 1, definitionDigest: "d", status: "active", nextRunAt: due, definition });

describe("batch sweep isolation", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("keeps scheduling other flows when one flow's write fails", async () => {
    db.flows.mockResolvedValueOnce([flow("f1"), flow("f2")]);
    db.moveFlow.mockRejectedValueOnce(new Error("db")).mockResolvedValueOnce({ count: 1 });
    expect(await tickSchedules(now)).toBe(1);
  });

  it("gives the schedule time back when the run can't be written, so the next tick creates it", async () => {
    db.flows.mockResolvedValueOnce([flow("f1")]);
    db.transaction.mockRejectedValueOnce(new Error("connection reset"));
    expect(await tickSchedules(now)).toBe(0);
    expect(db.moveFlow).toHaveBeenCalledTimes(2);
    expect(db.moveFlow.mock.calls[1]![0]).toEqual({ where: { id: "f1", nextRunAt: expect.any(Date) }, data: { nextRunAt: due, missedFrom: null, missedTo: null, missedCount: 0, missedAtLeast: false } });
  });

  it("does not give the time back when the run already exists", async () => {
    db.flows.mockResolvedValueOnce([flow("f1")]);
    db.transaction.mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
    expect(await tickSchedules(now)).toBe(0);
    expect(db.moveFlow).toHaveBeenCalledTimes(1);
  });

  it("after an outage runs only the newest missed time by default and keeps the rest as missed", async () => {
    const hourly = { ...definition, schedule: "0 * * * *" };
    const created: Array<{ logicalDate: Date; slaDueAt: Date | null }> = [];
    db.transaction.mockImplementation(async (fn: unknown) => (fn as (tx: unknown) => Promise<unknown>)({ batchRun: { create: async ({ data }: { data: { logicalDate: Date; slaDueAt: Date | null } }) => { created.push(data); return { id: `r${created.length}` }; } }, batchTaskRun: { createMany: async () => ({ count: 1 }) } }));
    db.flows.mockResolvedValueOnce([{ ...flow("f1"), definition: hourly, nextRunAt: new Date("2027-01-01T22:00:00Z"), missedCount: 0 }]);
    expect(await tickSchedules(now)).toBe(1);
    expect(created.map((c) => c.logicalDate.toISOString())).toEqual(["2027-01-02T03:00:00.000Z"]);
    expect(db.moveFlow.mock.calls[0]![0]).toMatchObject({ data: { nextRunAt: new Date("2027-01-02T04:00:00Z"), missedCount: 5, missedFrom: new Date("2027-01-01T22:00:00Z"), missedTo: new Date("2027-01-02T02:00:00Z") } });
    db.transaction.mockReset(); db.transaction.mockResolvedValue("run_1");
  });

  it("catches up each missed time oldest first when the flow asks for it, with the SLA only on the newest", async () => {
    const hourly = { ...definition, schedule: "0 * * * *", catchUp: "all" };
    const created: Array<{ logicalDate: Date; slaDueAt: Date | null }> = [];
    db.transaction.mockImplementation(async (fn: unknown) => (fn as (tx: unknown) => Promise<unknown>)({ batchRun: { create: async ({ data }: { data: { logicalDate: Date; slaDueAt: Date | null } }) => { created.push(data); return { id: `r${created.length}` }; } }, batchTaskRun: { createMany: async () => ({ count: 1 }) } }));
    db.flows.mockResolvedValueOnce([{ ...flow("f1"), definition: hourly, nextRunAt: new Date("2027-01-02T00:00:00Z"), missedCount: 0 }]);
    expect(await tickSchedules(now)).toBe(4);
    expect(created.map((c) => c.logicalDate.getUTCHours())).toEqual([0, 1, 2, 3]);
    expect(created.map((c) => c.slaDueAt !== null)).toEqual([false, false, false, true]);
    expect(db.moveFlow.mock.calls[0]![0]).toMatchObject({ data: { missedCount: 0 } });
    db.transaction.mockReset(); db.transaction.mockResolvedValue("run_1");
  });

  it("one failing lost-runner recovery or SLA alert doesn't stop the rest of the sweep", async () => {
    const task = (id: string) => ({ id, runId: `r_${id}`, flowId: "f", taskName: "a", attempt: 1, startedAt: null, attempts: [], logTail: null, status: "running" });
    db.staleTasks.mockResolvedValueOnce([task("t1"), task("t2")]);
    db.findRun.mockRejectedValueOnce(new Error("db")).mockResolvedValueOnce(null);
    const run = (id: string) => ({ id, organizationId: "o", flowId: "f", logicalDate: due, slaDueAt: due, status: "running" });
    db.lateRuns.mockResolvedValueOnce([run("r1"), run("r2")]);
    db.markRun.mockRejectedValueOnce(new Error("db")).mockResolvedValueOnce({ count: 0 });
    const r = await sweepBatch(now);
    expect(r).toEqual({ scheduled: 0, lost: 2, late: 2, errors: 2 });
    expect(db.updateTask).toHaveBeenCalledTimes(1);
    expect(db.markRun).toHaveBeenCalledTimes(2);
  });

  it("reads due flows oldest first", async () => {
    await tickSchedules(now);
    expect(db.flows).toHaveBeenCalledWith(expect.objectContaining({ orderBy: { nextRunAt: "asc" } }));
  });

  it("stops starting work once the 90 s budget is spent and counts the rest as deferred", async () => {
    // The clock passes the deadline after the first flow; nothing after it is touched, so it all stays due.
    let t = 0;
    const clock = () => t;
    db.flows.mockResolvedValueOnce([flow("f1"), flow("f2")]);
    db.moveFlow.mockImplementationOnce(async () => { t = 91_000; return { count: 1 }; });
    const task = (id: string) => ({ id, runId: `r_${id}`, flowId: "f", taskName: "a", attempt: 1, startedAt: null, attempts: [], logTail: null, status: "running" });
    db.staleTasks.mockResolvedValueOnce([task("t1"), task("t2")]);
    const run = (id: string) => ({ id, organizationId: "o", flowId: "f", logicalDate: due, slaDueAt: due, status: "running" });
    db.lateRuns.mockResolvedValueOnce([run("r1"), run("r2"), run("r3")]);
    const r = await sweepBatch(now, clock);
    expect(r).toEqual({ scheduled: 1, lost: 0, late: 0, deferred: 1 + 2 + 3 });
    expect(db.moveFlow).toHaveBeenCalledTimes(1);
    expect(db.findRun).not.toHaveBeenCalled();
    expect(db.markRun).not.toHaveBeenCalled();
  });

  it("announces missed SLAs a few at a time, not one after another", async () => {
    let inFlight = 0; let most = 0;
    db.markRun.mockImplementation(async () => { inFlight++; most = Math.max(most, inFlight); await new Promise((r) => setTimeout(r, 5)); inFlight--; return { count: 0 }; });
    const run = (id: string) => ({ id, organizationId: "o", flowId: "f", logicalDate: due, slaDueAt: due, status: "running" });
    db.lateRuns.mockResolvedValueOnce(Array.from({ length: 12 }, (_, i) => run(`r${i}`)));
    expect(await sweepBatch(now)).toEqual({ scheduled: 0, lost: 0, late: 12 });
    expect(most).toBe(5);
    db.markRun.mockReset(); db.markRun.mockResolvedValue({ count: 0 });
  });

  it("still recovers lost runners when scheduling fails", async () => {
    db.flows.mockRejectedValueOnce(new Error("db"));
    db.staleTasks.mockResolvedValueOnce([]);
    expect(await sweepBatch(now)).toEqual({ scheduled: 0, lost: 0, late: 0, errors: 1 });
    expect(db.staleTasks).toHaveBeenCalled();
    expect(db.lateRuns).toHaveBeenCalled();
  });
});
