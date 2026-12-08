/**
 * Agent goals: the runner behind /api/cron/agent-goals.
 *
 * Claims each due goal (a claim moves nextRunAt forward as a lease and counts the leg, so
 * overlapping cron runs never run a goal twice and a leg cut off by the function limit still
 * counts), rechecks that the person and the workspace still allow it, then runs one leg of the
 * Agent as that person in Build mode. A leg ends the goal as done, hands it to the person
 * (blocked, a proposal that needs approval, a switch turned off, out of credits), or leaves a
 * hand-off note for the next leg. Out of time or legs ends it; three failed legs in a row fail it.
 *
 * A goal never merges, deploys or approves anything. Every leg is a turn pair in the goal's own
 * conversation and an audit event; every ending emails the person once.
 *
 * Dependencies are injected so the whole flow is testable without a database.
 */
import { SELF_GATED_SHIPPING_TOOLS } from "./devSandbox";
import { backgroundCreditStopNext, isCreditStop } from "../../billing/agentCreditStop";
import { GOAL_LEG_GAP_MS, GOAL_LEG_STEPS, GOAL_MAX_LEGS, GOAL_WAITING_ERRORS, MAX_GOAL_FAILURES, goalLegPrompt, goalLegRefusal, goalLegVerdict, type AgentGoalRow, type AgentGoalStatus, type GoalLegUsage, type GoalPlanStep } from "./goals";

export type GoalLoopOutcome =
  | { kind: "final"; message: string }
  | { kind: "proposal"; message: string; toolName: string; args: Record<string, unknown>; riskLevel: string }
  | { kind: "error"; error: string };

export interface GoalLegFacts { isMember: boolean; canWrite: boolean; agentEnabled: boolean; devBranchWrites: boolean; backgroundGoals: boolean }

export interface GoalPatch {
  status?: AgentGoalStatus;
  notes?: string;
  lastSummary?: string;
  consecutiveFailures?: number;
  nextRunAt?: Date;
  finishedAt?: Date;
  plan?: GoalPlanStep[];
}

export interface GoalRunnerDeps {
  now: () => Date;
  /** Active goals whose next leg is due, oldest first. */
  findDue: (now: Date, limit: number) => Promise<AgentGoalRow[]>;
  /** Takes the leg: moves nextRunAt to the lease time and counts the leg, only if nobody else did. */
  claim: (row: AgentGoalRow, leaseUntil: Date) => Promise<boolean>;
  facts: (row: AgentGoalRow) => Promise<GoalLegFacts>;
  addTurn: (conversationId: string, role: "user" | "assistant", content: string) => Promise<void>;
  runAgent: (input: { goal: AgentGoalRow; prompt: string; maxDecisionSteps: number }) => Promise<{ outcome: GoalLoopOutcome; plan?: GoalPlanStep[]; usage?: GoalLegUsage | null }>;
  /** Adds one leg's model calls and tokens to the goal's running totals. */
  addUsage: (goal: AgentGoalRow, usage: GoalLegUsage) => Promise<void>;
  /** Stores a proposal for the person's approval; a refusal reason when no trustworthy preview could be made. */
  saveProposal: (goal: AgentGoalRow, outcome: Extract<GoalLoopOutcome, { kind: "proposal" }>) => Promise<{ ok: true } | { ok: false; error: string }>;
  save: (goal: AgentGoalRow, patch: GoalPatch) => Promise<void>;
  audit: (goal: AgentGoalRow, event: { kind: string; summary: string; detailJson?: Record<string, unknown> }) => Promise<void>;
  notify: (goal: AgentGoalRow, notice: { subject: string; text: string }) => Promise<void>;
}

export interface GoalRunSummary { claimed: number; continued: number; done: number; waiting: number; failed: number; outOfTime: number }

/** A leg that is cut off (function limit, crash) is picked up again after this long. */
export const GOAL_LEASE_MS = 10 * 60_000;
/** Don't start another leg after this much of the cron run has passed. */
export const GOAL_CLAIM_BUDGET_MS = 60_000;

const SUMMARY_LIMIT = 600;
const summarize = (text: string) => { const flat = text.replace(/\s+/g, " ").trim(); return flat.length > SUMMARY_LIMIT ? `${flat.slice(0, SUMMARY_LIMIT - 1)}…` : flat; };
const FOOT = "Open Agent in the V19 desktop app and look for the conversation named after the goal.";

async function runLeg(deps: GoalRunnerDeps, goal: AgentGoalRow, summary: GoalRunSummary): Promise<void> {
  const now = deps.now();
  const leg = goal.legCount + 1;
  const end = async (status: Exclude<AgentGoalStatus, "active">, text: string, subject: string, extra: GoalPatch = {}, next?: string) => {
    const finished = status !== "waiting_person";
    await deps.save(goal, { status, lastSummary: summarize(text), ...(finished ? { finishedAt: deps.now() } : {}), ...extra }).catch(() => undefined);
    await deps.audit(goal, { kind: `agent.goal_${status}`, summary: `Background goal "${goal.title}" ${status.replaceAll("_", " ")} after ${leg} leg(s)`, detailJson: { status, leg } }).catch(() => undefined);
    await deps.notify(goal, { subject: `${subject}: ${goal.title}`, text: `${text}\n\n${next ? `${next} ${FOOT}` : status === "waiting_person" ? `Nothing more happens until you answer. ${FOOT} Tell the Agent to resume the goal when you're ready.` : FOOT}` }).catch(() => undefined);
    if (status === "done") summary.done += 1;
    else if (status === "waiting_person") summary.waiting += 1;
    else if (status === "out_of_time") summary.outOfTime += 1;
    else summary.failed += 1;
  };

  if (now.getTime() >= goal.deadlineAt.getTime() || goal.legCount >= GOAL_MAX_LEGS) {
    await end("out_of_time", `Your V19 Agent ran out of ${goal.legCount >= GOAL_MAX_LEGS ? "legs" : "time"} before finishing "${goal.title}". Where it got to:\n\n${goal.notes ?? goal.lastSummary ?? "It left no note."}`, "Out of time");
    return;
  }

  let facts: GoalLegFacts;
  try { facts = await deps.facts(goal); }
  catch { await deps.save(goal, { nextRunAt: new Date(now.getTime() + GOAL_LEG_GAP_MS) }).catch(() => undefined); return; }
  const refusal = goalLegRefusal(facts);
  if (refusal) {
    if (!facts.isMember) await end("failed", `"${goal.title}" has ended. ${refusal}`, "Goal ended");
    else await end("waiting_person", `Your V19 Agent has paused "${goal.title}". ${refusal}`, "Goal paused");
    return;
  }

  const prompt = goalLegPrompt(goal, now);
  let outcome: GoalLoopOutcome;
  let plan: GoalPlanStep[] | undefined;
  try {
    await deps.addTurn(goal.conversationId, "user", prompt);
    let usage: GoalLegUsage | null | undefined;
    ({ outcome, plan, usage } = await deps.runAgent({ goal, prompt, maxDecisionSteps: GOAL_LEG_STEPS }));
    // Counted whatever the leg's ending, and never allowed to change it.
    if (usage) await deps.addUsage(goal, usage).catch(() => undefined);
  } catch {
    outcome = { kind: "error", error: "goal_leg_failed" };
  }
  const kept: GoalPatch = plan?.length ? { plan } : {};

  if (outcome.kind === "error") {
    const waiting = GOAL_WAITING_ERRORS[outcome.error];
    await deps.addTurn(goal.conversationId, "assistant", `This leg didn't finish: ${waiting ?? (outcome.error === "max_iterations_exceeded" ? "it ran out of steps." : "something went wrong.")}`).catch(() => undefined);
    if (waiting) {
      const next = isCreditStop(outcome.error) ? backgroundCreditStopNext(outcome.error, "Keep going on the goal (Agent → Details → Goals)") : undefined;
      await end("waiting_person", `Your V19 Agent has paused "${goal.title}". ${waiting}`, isCreditStop(outcome.error) ? "Goal waiting for AI credit" : "Goal paused", kept, next);
      return;
    }
    const failures = goal.consecutiveFailures + 1;
    if (failures >= MAX_GOAL_FAILURES) { await end("failed", `Your V19 Agent gave up on "${goal.title}" after ${failures} failed legs in a row (${outcome.error}). Where it got to:\n\n${goal.notes ?? "It left no note."}`, "Goal failed", { ...kept, consecutiveFailures: failures }); return; }
    await deps.save(goal, { ...kept, consecutiveFailures: failures, nextRunAt: new Date(deps.now().getTime() + GOAL_LEG_GAP_MS * failures), lastSummary: summarize(`Leg ${leg} failed (${outcome.error}); trying again.`) }).catch(() => undefined);
    await deps.audit(goal, { kind: "agent.goal_leg_failed", summary: `Background goal "${goal.title}" leg ${leg} failed: ${outcome.error}`, detailJson: { leg, error: outcome.error } }).catch(() => undefined);
    summary.continued += 1;
    return;
  }

  if (outcome.kind === "proposal") {
    const what = outcome.toolName.replaceAll("_", " ");
    if (SELF_GATED_SHIPPING_TOOLS.has(outcome.toolName)) {
      // Merges and deploys ask a person to approve the exact commit, which only a person in a chat can do.
      const text = `${outcome.message}\n\nA background goal never merges or deploys. To ship this, open a Build mode chat and ask the Agent to ${what.split(" ")[0]} it; it will ask you to approve the exact commit.`;
      await deps.addTurn(goal.conversationId, "assistant", text).catch(() => undefined);
      await end("waiting_person", `Your V19 Agent stopped "${goal.title}" because the next step is yours:\n\n${text}`, "Your turn", { ...kept, consecutiveFailures: 0 });
      return;
    }
    const saved = await deps.saveProposal(goal, outcome).catch(() => ({ ok: false as const, error: "proposal_unavailable" }));
    const text = saved.ok ? outcome.message : `I wanted to ${what} but couldn't prepare a trustworthy approval preview (${saved.error}), so nothing was proposed. ${outcome.message}`;
    await deps.addTurn(goal.conversationId, "assistant", text).catch(() => undefined);
    await end("waiting_person", `Your V19 Agent stopped "${goal.title}" because ${saved.ok ? `it needs your approval to ${what}` : "it needs you"}:\n\n${text}${saved.ok ? "\n\nNothing has changed yet. Approve or decline it in the goal's conversation." : ""}`, saved.ok ? "Approval needed" : "Your turn", { ...kept, consecutiveFailures: 0 });
    return;
  }

  await deps.addTurn(goal.conversationId, "assistant", outcome.message).catch(() => undefined);
  const verdict = goalLegVerdict(outcome.message);
  if (verdict.kind === "done") { await end("done", `Your V19 Agent finished "${goal.title}" in ${leg} leg(s):\n\n${verdict.text}`, "Goal done", { ...kept, consecutiveFailures: 0 }); return; }
  if (verdict.kind === "blocked") { await end("waiting_person", `Your V19 Agent needs you to go on with "${goal.title}":\n\n${verdict.text}`, "Your turn", { ...kept, consecutiveFailures: 0 }); return; }
  await deps.save(goal, { ...kept, notes: verdict.text, lastSummary: summarize(verdict.text), consecutiveFailures: 0, nextRunAt: new Date(deps.now().getTime() + GOAL_LEG_GAP_MS) }).catch(() => undefined);
  await deps.audit(goal, { kind: "agent.goal_leg_ran", summary: `Background goal "${goal.title}" finished leg ${leg} and continues`, detailJson: { leg } }).catch(() => undefined);
  summary.continued += 1;
}

export async function runDueGoals(deps: GoalRunnerDeps, limit = 4): Promise<GoalRunSummary> {
  const summary: GoalRunSummary = { claimed: 0, continued: 0, done: 0, waiting: 0, failed: 0, outOfTime: 0 };
  const started = deps.now();
  const due = await deps.findDue(started, limit);
  const claimed: AgentGoalRow[] = [];
  for (const goal of due) {
    if (deps.now().getTime() - started.getTime() > GOAL_CLAIM_BUDGET_MS) break;
    if (await deps.claim(goal, new Date(deps.now().getTime() + GOAL_LEASE_MS)).catch(() => false)) claimed.push(goal);
  }
  summary.claimed = claimed.length;
  // Goals belong to different people and conversations, so their legs run side by side.
  await Promise.all(claimed.map(goal => runLeg(deps, goal, summary).catch(() => undefined)));
  return summary;
}
