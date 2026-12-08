import { describe, expect, it, vi } from "vitest";
import { GOAL_LEASE_MS, runDueGoals, type GoalRunnerDeps } from "../goalRunner";
import { goalWaitingFor, type AgentGoalRow } from "../goals";

const NOW = new Date("2026-12-07T12:00:00Z");
function row(over: Partial<AgentGoalRow> = {}): AgentGoalRow {
  return { id: "g1", organizationId: "org", createdByUserId: "u1", conversationId: "c1", title: "Green tests", goal: "Fix the tests", repositoryFullName: "acme/app", status: "active", plan: null, notes: null, lastSummary: null, legCount: 0, consecutiveFailures: 0, nextRunAt: NOW, deadlineAt: new Date("2026-12-07T14:00:00Z"), finishedAt: null, createdAt: NOW, ...over };
}
const final = (message: string, plan?: { text: string; status: string }[]) => vi.fn(async () => ({ outcome: { kind: "final" as const, message }, plan }));
function deps(goals: AgentGoalRow[], over: Partial<GoalRunnerDeps> = {}) {
  return {
    now: () => NOW,
    findDue: vi.fn(async () => goals),
    claim: vi.fn(async () => true),
    facts: vi.fn(async () => ({ isMember: true, canWrite: true, agentEnabled: true, devBranchWrites: true, backgroundGoals: true })),
    addTurn: vi.fn(async () => undefined),
    runAgent: final("Committed the fix.\nGOAL CONTINUE: branch v19/fix, run sbx_1 pending"),
    addUsage: vi.fn(async () => undefined),
    saveProposal: vi.fn(async () => ({ ok: true as const })),
    save: vi.fn(async () => undefined),
    audit: vi.fn(async () => undefined),
    notify: vi.fn(async () => undefined),
    ...over,
  };
}

describe("goal runner", () => {
  it("adds each leg's model calls and tokens to the goal, whatever the leg's ending", async () => {
    const usage = { modelCalls: 3, inputTokens: 9000, outputTokens: 400, model: "anthropic/claude-haiku-4.5" };
    const d = deps([row()], { runAgent: vi.fn(async () => ({ outcome: { kind: "error" as const, error: "decision_malformed" }, usage })) });
    await runDueGoals(d);
    expect(d.addUsage).toHaveBeenCalledWith(expect.objectContaining({ id: "g1" }), usage);
  });
  it("counts nothing for a leg with no model call, and a failed count never changes the leg's ending", async () => {
    const none = deps([row()]);
    await runDueGoals(none);
    expect(none.addUsage).not.toHaveBeenCalled();
    const broken = deps([row()], {
      runAgent: vi.fn(async () => ({ outcome: { kind: "final" as const, message: "GOAL DONE: pull request 12 is open." }, usage: { modelCalls: 1, inputTokens: 10, outputTokens: 2, model: null } })),
      addUsage: vi.fn(async () => { throw new Error("database down"); }),
    });
    expect(await runDueGoals(broken)).toMatchObject({ done: 1 });
  });
  it("runs a leg, keeps the hand-off note and the plan, and schedules the next leg", async () => {
    const plan = [{ text: "Fix parser", status: "completed" }];
    const d = deps([row()], { runAgent: final("Done part one.\nGOAL CONTINUE: branch v19/fix, run sbx_1 pending", plan) });
    expect(await runDueGoals(d)).toMatchObject({ claimed: 1, continued: 1, done: 0 });
    expect(d.claim).toHaveBeenCalledWith(expect.objectContaining({ id: "g1" }), new Date(NOW.getTime() + GOAL_LEASE_MS));
    expect(d.runAgent).toHaveBeenCalledWith(expect.objectContaining({ maxDecisionSteps: 6, prompt: expect.stringContaining("leg 1 of at most 40") }));
    expect(d.save).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ plan, notes: "branch v19/fix, run sbx_1 pending", consecutiveFailures: 0, nextRunAt: new Date(NOW.getTime() + 60_000) }));
    expect(d.addTurn).toHaveBeenCalledTimes(2);
    expect(d.notify).not.toHaveBeenCalled();
  });
  it("finishes the goal and emails the person when the Agent says it is done", async () => {
    const d = deps([row({ legCount: 3 })], { runAgent: final("GOAL DONE: tests pass in sbx_4; pull request 12 is open.") });
    expect(await runDueGoals(d)).toMatchObject({ done: 1 });
    expect(d.save).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: "done", finishedAt: NOW }));
    expect(d.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ subject: "Goal done: Green tests", text: expect.stringContaining("tests pass in sbx_4") }));
    expect(d.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "agent.goal_done" }));
  });
  it("waits for the person when the Agent is blocked", async () => {
    const d = deps([row()], { runAgent: final("GOAL BLOCKED: I need the staging API URL.") });
    expect(await runDueGoals(d)).toMatchObject({ waiting: 1 });
    expect(d.save).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: "waiting_person" }));
    expect(vi.mocked(d.save).mock.calls[0][1]).not.toHaveProperty("finishedAt");
    expect(d.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ subject: "Your turn: Green tests" }));
  });
  it("never runs a goal that another cron run already claimed", async () => {
    const d = deps([row()], { claim: vi.fn(async () => false) });
    expect(await runDueGoals(d)).toMatchObject({ claimed: 0 });
    expect(d.runAgent).not.toHaveBeenCalled();
  });
  it("pauses without running when the admin switched background goals off", async () => {
    const d = deps([row()], { facts: vi.fn(async () => ({ isMember: true, canWrite: true, agentEnabled: true, devBranchWrites: true, backgroundGoals: false })) });
    expect(await runDueGoals(d)).toMatchObject({ waiting: 1 });
    expect(d.runAgent).not.toHaveBeenCalled();
    expect(d.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ text: expect.stringContaining("Background goals are switched off") }));
  });
  it("pauses without running when the person's role can no longer write", async () => {
    const d = deps([row()], { facts: vi.fn(async () => ({ isMember: true, canWrite: false, agentEnabled: true, devBranchWrites: true, backgroundGoals: true })) });
    expect(await runDueGoals(d)).toMatchObject({ waiting: 1 });
    expect(d.runAgent).not.toHaveBeenCalled();
  });
  it("ends the goal when the person left the workspace", async () => {
    const d = deps([row()], { facts: vi.fn(async () => ({ isMember: false, canWrite: false, agentEnabled: true, devBranchWrites: true, backgroundGoals: true })) });
    expect(await runDueGoals(d)).toMatchObject({ failed: 1 });
    expect(d.save).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: "failed" }));
    expect(d.runAgent).not.toHaveBeenCalled();
  });
  it("tries the leg again later when the workspace's settings can't be read, without running", async () => {
    const d = deps([row()], { facts: vi.fn(async () => { throw new Error("db"); }) });
    await runDueGoals(d);
    expect(d.runAgent).not.toHaveBeenCalled();
    expect(d.save).toHaveBeenCalledWith(expect.anything(), { nextRunAt: new Date(NOW.getTime() + 60_000) });
  });
  it("stops when it is out of time or legs, with where it got to", async () => {
    const late = deps([row({ deadlineAt: new Date("2026-12-07T11:59:00Z"), notes: "Branch v19/fix has the parser fix." })]);
    expect(await runDueGoals(late)).toMatchObject({ outOfTime: 1 });
    expect(late.runAgent).not.toHaveBeenCalled();
    expect(late.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ subject: "Out of time: Green tests", text: expect.stringContaining("Branch v19/fix has the parser fix.") }));
    const legs = deps([row({ legCount: 40 })]);
    expect(await runDueGoals(legs)).toMatchObject({ outOfTime: 1 });
    expect(legs.save).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: "out_of_time" }));
  });
  it("hands a merge or deploy to the person and stores no proposal for it", async () => {
    const d = deps([row()], { runAgent: vi.fn(async () => ({ outcome: { kind: "proposal" as const, message: "Merge pull request 12.", toolName: "merge_github_pull_request", args: { pullNumber: 12 }, riskLevel: "high" } })) });
    expect(await runDueGoals(d)).toMatchObject({ waiting: 1 });
    expect(d.saveProposal).not.toHaveBeenCalled();
    expect(d.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ subject: "Your turn: Green tests", text: expect.stringContaining("never merges or deploys") }));
  });
  it("stores any other change as a proposal and waits for approval", async () => {
    const d = deps([row()], { runAgent: vi.fn(async () => ({ outcome: { kind: "proposal" as const, message: "Commit the workflow fix.", toolName: "commit_github_file", args: { branch: "v19/fix", path: ".github/workflows/ci.yml" }, riskLevel: "medium" } })) });
    expect(await runDueGoals(d)).toMatchObject({ waiting: 1 });
    expect(d.saveProposal).toHaveBeenCalledOnce();
    expect(d.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ subject: "Approval needed: Green tests", text: expect.stringContaining("Nothing has changed yet") }));
  });
  it("says so when no trustworthy approval preview could be made", async () => {
    const d = deps([row()], { runAgent: vi.fn(async () => ({ outcome: { kind: "proposal" as const, message: "Commit.", toolName: "commit_github_file", args: {}, riskLevel: "medium" } })), saveProposal: vi.fn(async () => ({ ok: false as const, error: "file_unreadable" })) });
    expect(await runDueGoals(d)).toMatchObject({ waiting: 1 });
    expect(d.addTurn).toHaveBeenLastCalledWith("c1", "assistant", expect.stringContaining("nothing was proposed"));
  });
  it("retries a failed leg with a longer gap and gives up after three in a row", async () => {
    const failing = vi.fn(async () => ({ outcome: { kind: "error" as const, error: "tool_execution_failed" } }));
    const first = deps([row()], { runAgent: failing });
    expect(await runDueGoals(first)).toMatchObject({ continued: 1, failed: 0 });
    expect(first.save).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ consecutiveFailures: 1, nextRunAt: new Date(NOW.getTime() + 60_000) }));
    const third = deps([row({ consecutiveFailures: 2, notes: "Half way." })], { runAgent: failing });
    expect(await runDueGoals(third)).toMatchObject({ failed: 1 });
    expect(third.save).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: "failed", consecutiveFailures: 3 }));
    expect(third.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ subject: "Goal failed: Green tests", text: expect.stringContaining("Half way.") }));
  });
  it("counts a leg that threw as a failed leg", async () => {
    const d = deps([row()], { runAgent: vi.fn(async () => { throw new Error("boom"); }) });
    expect(await runDueGoals(d)).toMatchObject({ continued: 1 });
    expect(d.save).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ consecutiveFailures: 1 }));
  });
  it("waits for a person instead of retrying when the workspace doesn't have enough AI credit, and says how to go on", async () => {
    const d = deps([row()], { runAgent: vi.fn(async () => ({ outcome: { kind: "error" as const, error: "workspace_ai_credit_pool_exhausted" } })) });
    expect(await runDueGoals(d)).toMatchObject({ waiting: 1, failed: 0 });
    const notice = (d.notify as ReturnType<typeof vi.fn>).mock.calls[0][1] as { subject: string; text: string };
    expect(notice.subject).toBe("Goal waiting for AI credit: Green tests");
    expect(notice.text).toContain("doesn't have enough AI credit for the next step");
    expect(notice.text).toContain("Add credit in the V19 desktop app");
    expect(notice.text).toContain("then press Keep going");
    expect(notice.text).not.toMatch(/out of AI credits/);
    // The saved summary ends with the reason, so the desktop can offer credit in place.
    const saved = (d.save as ReturnType<typeof vi.fn>).mock.calls.at(-1)![1] as { status: string; lastSummary: string };
    expect(goalWaitingFor({ status: saved.status, lastSummary: saved.lastSummary })).toBe("workspace_ai_credit_pool_exhausted");
  });
  it("keeps the plain pause wording for a waiting reason that is not about money", async () => {
    const d = deps([row()], { runAgent: vi.fn(async () => ({ outcome: { kind: "error" as const, error: "workspace_ai_disabled" } })) });
    await runDueGoals(d);
    expect(d.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ subject: "Goal paused: Green tests", text: expect.stringContaining("Nothing more happens until you answer.") }));
  });
  it("runs different people's goals in the same tick", async () => {
    const d = deps([row(), row({ id: "g2", conversationId: "c2", createdByUserId: "u2" })]);
    expect(await runDueGoals(d)).toMatchObject({ claimed: 2, continued: 2 });
    expect(d.runAgent).toHaveBeenCalledTimes(2);
  });
});
