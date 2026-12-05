import { describe, expect, it, vi } from "vitest";
import { executeRoutineTool, type AgentRoutineRow, type RoutineRepo } from "../routineStore";

function row(over: Partial<AgentRoutineRow> = {}): AgentRoutineRow {
  return { id: "r1", organizationId: "org", createdByUserId: "u1", conversationId: "c1", kind: "watch", name: "Errors", instruction: "Error rate above 2%", cadence: "hourly", atHour: 9, atMinute: 0, dayOfWeek: 1, timezone: "UTC", enabled: true, nextRunAt: new Date("2026-12-05T11:00:00Z"), lastRunAt: null, lastStatus: null, lastSummary: null, consecutiveFailures: 0, runCount: 0, ...over };
}

function repo(over: { count?: number; existing?: AgentRoutineRow | null } = {}) {
  const r = {
    agentRoutine: {
      findMany: vi.fn(async () => [row()]),
      findFirst: vi.fn(async () => over.existing === undefined ? row() : over.existing),
      count: vi.fn(async () => over.count ?? 0),
      create: vi.fn(async ({ data }: { data: Partial<AgentRoutineRow> }) => row({ ...data, id: "new" })),
      update: vi.fn(async ({ data }: { data: Partial<AgentRoutineRow> }) => row(data)),
      delete: vi.fn(async () => ({})),
    },
    agentConversation: { create: vi.fn(async () => ({ id: "conv-new" })) },
  };
  return r as typeof r & RoutineRepo;
}

const owner = { organizationId: "org", userId: "u1", role: "developer" };
const audit = vi.fn(async () => undefined);

describe("routine tools", () => {
  it("creates a routine with its own conversation and audits it", async () => {
    const db = repo();
    const result = await executeRoutineTool(db, owner, "create_agent_routine", { kind: "watch", name: "Errors", instruction: "Alert if error rate > 2%", cadence: "every_15_minutes" }, audit);
    expect(result).toMatchObject({ ok: true, result: { kind: "agent_routine", routine: { name: "Errors", when: "Every 15 minutes", status: "active", conversationId: "conv-new" } } });
    expect(db.agentRoutine.create).toHaveBeenCalledWith({ data: expect.objectContaining({ createdByUserId: "u1", conversationId: "conv-new", nextRunAt: expect.any(Date) }) });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ kind: "agent.routine_created" }));
  });
  it("refuses a 21st active routine", async () => {
    const db = repo({ count: 20 });
    expect(await executeRoutineTool(db, owner, "create_agent_routine", { kind: "watch", name: "E", instruction: "x", cadence: "hourly" }, audit)).toEqual({ ok: false, error: "routine_limit_reached" });
    expect(db.agentRoutine.create).not.toHaveBeenCalled();
  });
  it("lets only the creator or an owner/admin change a routine", async () => {
    const db = repo({ existing: row({ createdByUserId: "someone-else" }) });
    expect(await executeRoutineTool(db, owner, "manage_agent_routine", { routineId: "r1", action: "pause" }, audit)).toEqual({ ok: false, error: "routine_not_yours" });
    expect(await executeRoutineTool(db, { ...owner, role: "admin" }, "manage_agent_routine", { routineId: "r1", action: "pause" }, audit)).toMatchObject({ ok: true });
    expect(db.agentRoutine.update).toHaveBeenCalledWith({ where: { id: "r1" }, data: { enabled: false } });
  });
  it("resumes with a fresh failure count and next run, and deletes", async () => {
    const db = repo({ existing: row({ enabled: false, consecutiveFailures: 3 }) });
    await executeRoutineTool(db, owner, "manage_agent_routine", { routineId: "r1", action: "resume" }, audit);
    expect(db.agentRoutine.update).toHaveBeenCalledWith({ where: { id: "r1" }, data: expect.objectContaining({ enabled: true, consecutiveFailures: 0, nextRunAt: expect.any(Date) }) });
    expect(await executeRoutineTool(db, owner, "manage_agent_routine", { routineId: "r1", action: "delete" }, audit)).toMatchObject({ ok: true, result: { kind: "agent_routine_deleted" } });
  });
  it("lists only the person's own routines unless they manage the workspace", async () => {
    const db = repo();
    await executeRoutineTool(db, owner, "list_agent_routines", {}, audit);
    expect(db.agentRoutine.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org", createdByUserId: "u1" } }));
    await executeRoutineTool(db, { ...owner, role: "owner" }, "list_agent_routines", {}, audit);
    expect(db.agentRoutine.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { organizationId: "org" } }));
  });
  it("reports storage failure instead of throwing", async () => {
    const db = repo();
    db.agentRoutine.count.mockRejectedValue(new Error("no table"));
    expect(await executeRoutineTool(db, owner, "create_agent_routine", { kind: "watch", name: "E", instruction: "x", cadence: "hourly" }, audit)).toEqual({ ok: false, error: "routines_unavailable" });
  });
});
