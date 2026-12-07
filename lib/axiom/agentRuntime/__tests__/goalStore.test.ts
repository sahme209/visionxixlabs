import { describe, expect, it, vi } from "vitest";
import { executeGoalTool, manageGoal, startGoal, type GoalRepo } from "../goalStore";
import type { AgentGoalRow } from "../goals";

const NOW = new Date("2026-12-07T12:00:00Z");
function row(over: Partial<AgentGoalRow> = {}): AgentGoalRow {
  return { id: "g1", organizationId: "org", createdByUserId: "u1", conversationId: "c1", title: "Green tests", goal: "Fix the tests", repositoryFullName: null, status: "active", plan: null, notes: null, lastSummary: null, legCount: 0, consecutiveFailures: 0, nextRunAt: NOW, deadlineAt: new Date("2026-12-07T14:00:00Z"), finishedAt: null, createdAt: NOW, ...over };
}
function repo(existing: AgentGoalRow | null = null, counts: [number, number] = [0, 0]) {
  const count = vi.fn().mockResolvedValueOnce(counts[0]).mockResolvedValueOnce(counts[1]);
  const r = {
    agentGoal: {
      findMany: vi.fn(async () => existing ? [existing] : []),
      findFirst: vi.fn(async () => existing),
      count,
      create: vi.fn(async ({ data }: { data: Partial<AgentGoalRow> }) => row({ ...data })),
      update: vi.fn(async ({ data }: { data: Partial<AgentGoalRow> }) => row({ ...existing, ...data })),
    },
    agentConversation: { create: vi.fn(async () => ({ id: "conv1" })) },
  };
  return r as typeof r & GoalRepo;
}
const actor = { organizationId: "org", userId: "u1", role: "operator" };
const audit = vi.fn(async () => undefined);

describe("agent goal store", () => {
  it("starts a goal in its own conversation, due now, with a deadline", async () => {
    const r = repo();
    const result = await startGoal(r, actor, { title: "Green tests", goal: "Fix the tests", hours: 3 }, audit, NOW);
    expect(result).toMatchObject({ ok: true, result: { kind: "agent_goal", goal: { status: "active", title: "Green tests" } } });
    expect(r.agentConversation.create).toHaveBeenCalledWith({ data: { organizationId: "org", userId: "u1", title: "Goal: Green tests" } });
    expect(r.agentGoal.create).toHaveBeenCalledWith({ data: expect.objectContaining({ createdByUserId: "u1", conversationId: "conv1", status: "active", nextRunAt: NOW, deadlineAt: new Date("2026-12-07T15:00:00Z") }) });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ kind: "agent.goal_started" }));
  });
  it("refuses a second open goal for the same person and a fourth in the workspace", async () => {
    expect(await startGoal(repo(null, [1, 1]), actor, { title: "t", goal: "g" }, audit, NOW)).toMatchObject({ ok: false, error: expect.stringContaining("goal_already_running") });
    const r = repo(null, [0, 3]);
    expect(await startGoal(r, actor, { title: "t", goal: "g" }, audit, NOW)).toMatchObject({ ok: false, error: expect.stringContaining("goal_workspace_limit_reached") });
    expect(r.agentGoal.create).not.toHaveBeenCalled();
  });
  it("stops a goal for its starter or an admin, not for anyone else", async () => {
    const r = repo(row());
    expect(await manageGoal(r, actor, { goalId: "g1", action: "stop" }, audit, NOW)).toMatchObject({ ok: true, result: { goal: { status: "stopped" } } });
    expect(r.agentGoal.update).toHaveBeenCalledWith({ where: { id: "g1" }, data: expect.objectContaining({ status: "stopped", finishedAt: NOW }) });
    expect(await manageGoal(repo(row()), { ...actor, userId: "u2", role: "admin" }, { goalId: "g1", action: "stop" }, audit, NOW)).toMatchObject({ ok: true });
    expect(await manageGoal(repo(row()), { ...actor, userId: "u2" }, { goalId: "g1", action: "stop" }, audit, NOW)).toEqual({ ok: false, error: "goal_not_yours" });
    expect(await manageGoal(repo(row({ status: "done" })), actor, { goalId: "g1", action: "stop" }, audit, NOW)).toEqual({ ok: false, error: "goal_already_finished" });
  });
  it("resumes a waiting goal with the person's answer and at least an hour left", async () => {
    const r = repo(row({ status: "waiting_person", notes: "Need the API URL.", consecutiveFailures: 2, deadlineAt: new Date("2026-12-07T12:10:00Z") }));
    expect(await manageGoal(r, actor, { goalId: "g1", action: "resume", note: "Use https://api.example.test" }, audit, NOW)).toMatchObject({ ok: true, result: { goal: { status: "active" } } });
    expect(r.agentGoal.update).toHaveBeenCalledWith({ where: { id: "g1" }, data: { status: "active", finishedAt: null, consecutiveFailures: 0, nextRunAt: NOW, notes: "Need the API URL.\n\nMy answer when I resumed you: Use https://api.example.test", deadlineAt: new Date("2026-12-07T13:00:00Z") } });
  });
  it("lets only the starter resume, even for an admin, because it works with the starter's access", async () => {
    expect(await manageGoal(repo(row({ status: "waiting_person" })), { ...actor, userId: "u2", role: "owner" }, { goalId: "g1", action: "resume" }, audit, NOW)).toEqual({ ok: false, error: "goal_not_yours" });
  });
  it("checks the limits again when a finished goal is resumed", async () => {
    expect(await manageGoal(repo(row({ status: "stopped" }), [1, 1]), actor, { goalId: "g1", action: "resume" }, audit, NOW)).toEqual({ ok: false, error: "goal_already_running" });
    expect(await manageGoal(repo(row({ status: "out_of_time" }), [0, 1]), actor, { goalId: "g1", action: "resume" }, audit, NOW)).toMatchObject({ ok: true });
    expect(await manageGoal(repo(row({ status: "done" })), actor, { goalId: "g1", action: "resume" }, audit, NOW)).toEqual({ ok: false, error: "goal_already_finished" });
  });
  it("refuses malformed manage requests and other workspaces' goals", async () => {
    expect(await manageGoal(repo(row()), actor, { goalId: "g1", action: "delete" }, audit, NOW)).toEqual({ ok: false, error: "goal_action_invalid" });
    expect(await manageGoal(repo(row()), actor, { goalId: "g1", action: "stop", asUser: "u9" }, audit, NOW)).toEqual({ ok: false, error: "goal_action_invalid" });
    const r = repo(null);
    expect(await manageGoal(r, actor, { goalId: "g1", action: "stop" }, audit, NOW)).toEqual({ ok: false, error: "goal_not_found" });
    expect(r.agentGoal.findFirst).toHaveBeenCalledWith({ where: { id: "g1", organizationId: "org" } });
  });
  it("lists a member's own goals and every goal for an admin", async () => {
    const r = repo(row());
    await executeGoalTool(r, actor, "list_agent_goals", {}, audit);
    expect(r.agentGoal.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "org", createdByUserId: "u1" } }));
    await executeGoalTool(r, { ...actor, role: "admin" }, "list_agent_goals", {}, audit);
    expect(r.agentGoal.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { organizationId: "org" } }));
  });
  it("answers plainly when storage is not ready", async () => {
    const r = repo();
    r.agentGoal.findMany.mockRejectedValue(new Error("no table"));
    expect(await executeGoalTool(r, actor, "list_agent_goals", {}, audit)).toEqual({ ok: false, error: "goals_unavailable" });
  });
});
