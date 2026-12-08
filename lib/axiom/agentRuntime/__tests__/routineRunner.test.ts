import { describe, expect, it, vi } from "vitest";
import { ROUTINE_CLAIM_BUDGET_MS, runDueRoutines, type RoutineRunnerDeps } from "../routineRunner";
import type { AgentRoutineRow } from "../routineStore";

function row(over: Partial<AgentRoutineRow> = {}): AgentRoutineRow {
  return { id: "r1", organizationId: "org", createdByUserId: "u1", conversationId: "c1", kind: "watch", name: "Errors", instruction: "Error rate above 2%", cadence: "hourly", atHour: 9, atMinute: 0, dayOfWeek: 1, timezone: "UTC", enabled: true, nextRunAt: new Date("2026-12-05T10:00:00Z"), lastRunAt: null, lastStatus: null, lastSummary: null, consecutiveFailures: 0, runCount: 0, ...over };
}

function deps(routines: AgentRoutineRow[], over: Partial<RoutineRunnerDeps> = {}) {
  const d = {
    now: () => new Date("2026-12-05T10:01:00Z"),
    findDue: vi.fn(async () => routines),
    claim: vi.fn(async () => true),
    isMember: vi.fn(async () => true),
    addTurn: vi.fn(async () => undefined),
    runAgent: vi.fn(async () => ({ kind: "final" as const, message: "OK: all quiet" })),
    saveProposal: vi.fn(async () => ({ ok: true as const })),
    record: vi.fn(async () => undefined),
    audit: vi.fn(async () => undefined),
    notify: vi.fn(async () => undefined),
    ...over,
  };
  return d;
}

describe("routine runner", () => {
  it("runs a watch read-only and stays quiet when all is well", async () => {
    const d = deps([row()]);
    expect(await runDueRoutines(d)).toMatchObject({ claimed: 1, ok: 1, alerts: 0 });
    expect(d.claim).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }), new Date("2026-12-05T11:00:00Z"));
    expect(d.runAgent).toHaveBeenCalledWith(expect.objectContaining({ operationMode: "inspect", maxDecisionSteps: 4 }));
    expect(d.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: "ok", consecutiveFailures: 0, pause: false }));
    expect(d.notify).not.toHaveBeenCalled();
  });
  it("alerts the creator when a watch says ALERT", async () => {
    const d = deps([row()], { runAgent: vi.fn(async () => ({ kind: "final" as const, message: "ALERT: error rate is 4.1%" })) });
    expect(await runDueRoutines(d)).toMatchObject({ alerts: 1 });
    expect(d.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ subject: "Alert: Errors" }));
    expect(d.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "agent.routine_alert" }));
  });
  it("runs a scheduled task proposal-only and stores a change for approval", async () => {
    const d = deps([row({ kind: "schedule", name: "Cleanup" })], { runAgent: vi.fn(async () => ({ kind: "proposal" as const, message: "Restart the worker", toolName: "trigger_aws_deploy", args: {}, riskLevel: "high" })) });
    expect(await runDueRoutines(d)).toMatchObject({ proposals: 1 });
    expect(d.runAgent).toHaveBeenCalledWith(expect.objectContaining({ operationMode: "deepops" }));
    expect(d.saveProposal).toHaveBeenCalled();
    expect(d.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ subject: "Approval needed: Cleanup" }));
  });
  it("sends a scheduled task's answer to the person each run", async () => {
    const d = deps([row({ kind: "schedule", name: "Morning summary" })], { runAgent: vi.fn(async () => ({ kind: "final" as const, message: "2 deploys failed overnight." })) });
    await runDueRoutines(d);
    expect(d.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ subject: "Morning summary" }));
  });
  it("skips a routine another run already claimed", async () => {
    const d = deps([row()], { claim: vi.fn(async () => false) });
    expect(await runDueRoutines(d)).toMatchObject({ claimed: 0 });
    expect(d.runAgent).not.toHaveBeenCalled();
  });
  it("pauses at once when a run stops for AI credit, and says how to go on", async () => {
    const d = deps([row()], { runAgent: vi.fn(async () => ({ kind: "error" as const, error: "workspace_ai_credit_pool_exhausted" })) });
    expect(await runDueRoutines(d)).toMatchObject({ failed: 1, paused: 1 });
    expect(d.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ consecutiveFailures: 1, pause: true }));
    const notice = (d.notify as ReturnType<typeof vi.fn>).mock.calls[0][1] as { subject: string; text: string };
    expect(notice.text).toContain("doesn't have enough AI credit for the next step");
    expect(notice.text).toContain("then press Resume on the routine");
    expect(notice.text).not.toContain("once that's fixed");
  });
  it("counts failures and pauses after the third in a row", async () => {
    const d = deps([row({ consecutiveFailures: 2 })], { runAgent: vi.fn(async () => ({ kind: "error" as const, error: "max_iterations_exceeded" })) });
    expect(await runDueRoutines(d)).toMatchObject({ failed: 1, paused: 1 });
    expect(d.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: "failed", consecutiveFailures: 3, pause: true }));
    expect(d.notify).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ subject: "Routine paused: Errors" }));
  });
  it("pauses straight away when the creator left the workspace, without running", async () => {
    const d = deps([row()], { isMember: vi.fn(async () => false) });
    expect(await runDueRoutines(d)).toMatchObject({ paused: 1 });
    expect(d.runAgent).not.toHaveBeenCalled();
  });
  it("treats a proposal without a trustworthy preview as a failed run", async () => {
    const d = deps([row({ kind: "schedule" })], {
      runAgent: vi.fn(async () => ({ kind: "proposal" as const, message: "x", toolName: "trigger_aws_deploy", args: {}, riskLevel: "high" })),
      saveProposal: vi.fn(async () => ({ ok: false as const, error: "target_unverified" })),
    });
    expect(await runDueRoutines(d)).toMatchObject({ failed: 1, proposals: 0 });
  });

  it("stops claiming routines once the run's time budget is spent, leaving the rest for the next tick", async () => {
    const start = new Date("2026-12-05T10:01:00Z").getTime();
    let t = start;
    const d = deps([row({ id: "a" }), row({ id: "b" }), row({ id: "c" })], {
      now: () => new Date(t),
      runAgent: vi.fn(async () => { t += ROUTINE_CLAIM_BUDGET_MS + 1; return { kind: "final" as const, message: "OK" }; }),
    });
    expect(await runDueRoutines(d)).toMatchObject({ claimed: 1, ok: 1 });
    expect(d.claim).toHaveBeenCalledTimes(1);
  });
});
