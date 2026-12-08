/**
 * Agent routines — the runner behind /api/cron/agent-routines.
 *
 * Claims each due routine (so overlapping cron runs never run it twice), checks
 * its creator is still an accepted member, then runs the Agent once as that
 * person:
 *
 *   - a watch runs read-only (Inspect mode) and alerts only on "ALERT:",
 *   - a scheduled task runs proposal-only: anything that would change
 *     something becomes a proposal waiting for a person's approval.
 *
 * No run executes a write, merge or deploy, and a run cannot create or change
 * routines. A routine pauses itself after MAX_ROUTINE_FAILURES failed runs in
 * a row. Every run is a turn pair in the routine's own conversation and an
 * audit event; alerts, proposals and self-pauses also notify the creator.
 *
 * Dependencies are injected so the whole flow is testable without a database.
 */
import { BACKGROUND_CREDIT_STOP_TEXT, backgroundCreditStopNext, isCreditStop } from "../../billing/agentCreditStop";
import { MAX_ROUTINE_FAILURES, nextRoutineRunAt, ROUTINE_DECISION_STEPS, routineRunPrompt, watchVerdict, type AgentRoutineCadence, type AgentRoutineKind } from "./routines";
import type { AgentRoutineRow } from "./routineStore";

export type RoutineRunStatus = "ok" | "alert" | "proposal" | "failed";

export type RoutineLoopOutcome =
  | { kind: "final"; message: string }
  | { kind: "proposal"; message: string; toolName: string; args: Record<string, unknown>; riskLevel: string }
  | { kind: "error"; error: string };

export interface RoutineRunnerDeps {
  now: () => Date;
  /** Due, enabled routines, oldest first. */
  findDue: (now: Date, limit: number) => Promise<AgentRoutineRow[]>;
  /** Moves nextRunAt forward only if nobody else did; false when another run claimed it. */
  claim: (row: AgentRoutineRow, nextRunAt: Date) => Promise<boolean>;
  isMember: (organizationId: string, userId: string) => Promise<boolean>;
  addTurn: (conversationId: string, role: "user" | "assistant", content: string) => Promise<void>;
  runAgent: (input: { routine: AgentRoutineRow; prompt: string; operationMode: "inspect" | "deepops"; maxDecisionSteps: number }) => Promise<RoutineLoopOutcome>;
  /** Stores a proposal for a person's approval; returns a refusal reason when no trustworthy preview could be made. */
  saveProposal: (routine: AgentRoutineRow, outcome: Extract<RoutineLoopOutcome, { kind: "proposal" }>) => Promise<{ ok: true } | { ok: false; error: string }>;
  record: (routine: AgentRoutineRow, result: { status: RoutineRunStatus; summary: string; consecutiveFailures: number; pause: boolean; ranAt: Date }) => Promise<void>;
  audit: (routine: AgentRoutineRow, event: { kind: string; summary: string; detailJson?: Record<string, unknown> }) => Promise<void>;
  notify: (routine: AgentRoutineRow, notice: { subject: string; text: string }) => Promise<void>;
}

export interface RoutineRunSummary { claimed: number; ok: number; alerts: number; proposals: number; failed: number; paused: number }

const SUMMARY_LIMIT = 280;
const summarize = (text: string) => { const flat = text.replace(/\s+/g, " ").trim(); return flat.length > SUMMARY_LIMIT ? `${flat.slice(0, SUMMARY_LIMIT - 1)}…` : flat; };

const FAILURE_TEXT: Record<string, string> = {
  workspace_agent_disabled: "The Agent is switched off for this workspace.",
  workspace_agent_policy_unavailable: "The Agent's workspace settings couldn't be read.",
  workspace_ai_disabled: "AI is switched off for this workspace.",
  ...BACKGROUND_CREDIT_STOP_TEXT,
  workspace_ai_byok_key_failed: "Anthropic rejected the workspace's own key or rate-limited it.",
  agent_tool_not_allowed: "It tried to use a tool the Agent isn't allowed to use here.",
  max_iterations_exceeded: "It ran out of steps before finishing; try a narrower instruction.",
};

/**
 * Don't claim another routine after this much of the run has passed. A claim moves
 * nextRunAt forward, so a routine claimed and then cut off by the 300 s function
 * limit would silently skip a whole cadence. Unclaimed routines run next tick.
 */
export const ROUTINE_CLAIM_BUDGET_MS = 150_000;

export async function runDueRoutines(deps: RoutineRunnerDeps, limit = 8): Promise<RoutineRunSummary> {
  const summary: RoutineRunSummary = { claimed: 0, ok: 0, alerts: 0, proposals: 0, failed: 0, paused: 0 };
  const now = deps.now();
  const due = await deps.findDue(now, limit);
  for (const routine of due) {
    if (deps.now().getTime() - now.getTime() > ROUTINE_CLAIM_BUDGET_MS) break;
    const spec = { cadence: routine.cadence as AgentRoutineCadence, atHour: routine.atHour, atMinute: routine.atMinute, dayOfWeek: routine.dayOfWeek, timezone: routine.timezone };
    if (!(await deps.claim(routine, nextRoutineRunAt(spec, now)).catch(() => false))) continue;
    summary.claimed += 1;
    const ranAt = deps.now();
    const fail = async (reason: string, permanent = false, next?: string) => {
      const failures = routine.consecutiveFailures + 1;
      const pause = permanent || failures >= MAX_ROUTINE_FAILURES;
      const text = pause ? `Paused after this failure: ${reason}` : reason;
      await deps.record(routine, { status: "failed", summary: summarize(text), consecutiveFailures: failures, pause, ranAt }).catch(() => undefined);
      await deps.audit(routine, { kind: pause ? "agent.routine_paused" : "agent.routine_failed", summary: `Routine "${routine.name}" ${pause ? "paused itself" : "run failed"}: ${reason}` }).catch(() => undefined);
      summary.failed += 1;
      if (pause) {
        summary.paused += 1;
        await deps.notify(routine, { subject: `Routine paused: ${routine.name}`, text: `Your V19 Agent routine "${routine.name}" has paused itself. ${reason}\n\n${next ?? "Resume it from Agent → Details → Routines once that's fixed."}` }).catch(() => undefined);
      }
    };

    if (!(await deps.isMember(routine.organizationId, routine.createdByUserId).catch(() => true))) {
      await fail("The person who set it up is no longer a member of this workspace.", true);
      continue;
    }

    const prompt = routineRunPrompt({ kind: routine.kind as AgentRoutineKind, name: routine.name, instruction: routine.instruction });
    let outcome: RoutineLoopOutcome;
    try {
      await deps.addTurn(routine.conversationId, "user", prompt);
      outcome = await deps.runAgent({ routine, prompt, operationMode: routine.kind === "watch" ? "inspect" : "deepops", maxDecisionSteps: ROUTINE_DECISION_STEPS });
    } catch {
      outcome = { kind: "error", error: "routine_run_failed" };
    }

    if (outcome.kind === "error") {
      await deps.addTurn(routine.conversationId, "assistant", `This run didn't finish: ${FAILURE_TEXT[outcome.error] ?? "something went wrong."}`).catch(() => undefined);
      // A money stop won't fix itself by the next run: pause now and say how to go on, rather than
      // failing quietly for three cadences first.
      await fail(FAILURE_TEXT[outcome.error] ?? `The run failed (${outcome.error}).`, isCreditStop(outcome.error), isCreditStop(outcome.error) ? backgroundCreditStopNext(outcome.error, "Resume on the routine (Agent → Details → Routines)") : undefined);
      continue;
    }

    if (outcome.kind === "proposal") {
      const saved = await deps.saveProposal(routine, outcome).catch(() => ({ ok: false as const, error: "proposal_unavailable" }));
      if (!saved.ok) {
        await deps.addTurn(routine.conversationId, "assistant", `I couldn't prepare a trustworthy approval preview, so no change was proposed. ${saved.error}`).catch(() => undefined);
        await fail(`It wanted to propose a change but couldn't prepare a trustworthy preview (${saved.error}).`);
        continue;
      }
      await deps.addTurn(routine.conversationId, "assistant", outcome.message).catch(() => undefined);
      await deps.record(routine, { status: "proposal", summary: summarize(outcome.message), consecutiveFailures: 0, pause: false, ranAt }).catch(() => undefined);
      await deps.audit(routine, { kind: "agent.routine_ran", summary: `Routine "${routine.name}" proposed ${outcome.toolName.replaceAll("_", " ")} for approval`, detailJson: { status: "proposal", toolName: outcome.toolName } }).catch(() => undefined);
      await deps.notify(routine, { subject: `Approval needed: ${routine.name}`, text: `Your V19 Agent routine "${routine.name}" proposed a change that needs your approval:\n\n${outcome.message}\n\nReview it in the routine's conversation in Agent. Nothing has changed yet.` }).catch(() => undefined);
      summary.proposals += 1;
      continue;
    }

    await deps.addTurn(routine.conversationId, "assistant", outcome.message).catch(() => undefined);
    const status: RoutineRunStatus = routine.kind === "watch" ? watchVerdict(outcome.message) : "ok";
    await deps.record(routine, { status, summary: summarize(outcome.message), consecutiveFailures: 0, pause: false, ranAt }).catch(() => undefined);
    await deps.audit(routine, { kind: status === "alert" ? "agent.routine_alert" : "agent.routine_ran", summary: `Routine "${routine.name}" ${status === "alert" ? "raised an alert" : "ran"}`, detailJson: { status } }).catch(() => undefined);
    if (status === "alert") {
      summary.alerts += 1;
      await deps.notify(routine, { subject: `Alert: ${routine.name}`, text: `Your V19 Agent watch "${routine.name}" needs your attention:\n\n${outcome.message}\n\nSee the full run in the routine's conversation in Agent.` }).catch(() => undefined);
    } else {
      summary.ok += 1;
      // A scheduled task's answer is what the person asked for, so it is sent each run.
      if (routine.kind === "schedule") await deps.notify(routine, { subject: routine.name, text: `${outcome.message}\n\n— Your V19 Agent routine "${routine.name}".` }).catch(() => undefined);
    }
  }
  return summary;
}
