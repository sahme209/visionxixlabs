/**
 * Agent goals: keep working toward one goal in the background.
 *
 * Pure kernel (no I/O). A person in Build mode asks the Agent to keep going until something is done
 * ("get the failing tests on this branch green and open a pull request"). The goal then runs in short
 * legs from a cron, as that person, with no desktop session open:
 *
 *   - each leg is one bounded Agent run in Build mode. It may read, research, run sandbox commands and
 *     write to the Agent's own v19/* working branches (branch, commit, pull request) and nothing else;
 *   - anything that needs a person (a merge, a deploy, a CI/CD file, an environment, any proposal) stops
 *     the goal and waits for them. A goal never approves, merges or deploys;
 *   - the Agent keeps a to-do list and a hand-off note between legs, so it resumes where it stopped;
 *   - it must check its own work before it says it is done, and say plainly when it could not;
 *   - it ends when done, blocked, stopped by a person, out of time or legs, or after three failed legs.
 *
 * An admin switches this on per workspace (off by default), and every leg rechecks the person's
 * membership and role and the workspace's switches before it does anything.
 */
import { BACKGROUND_CREDIT_STOP_TEXT } from "../../billing/agentCreditStop";
import { classifyDevSandboxWrite, SELF_GATED_SHIPPING_TOOLS } from "./devSandbox";

export const GOAL_START_TOOL = "start_agent_goal";
export const GOAL_WRITE_TOOLS: ReadonlySet<string> = new Set([GOAL_START_TOOL, "manage_agent_goal"]);
export const GOAL_TOOLS: ReadonlySet<string> = new Set(["list_agent_goals", ...GOAL_WRITE_TOOLS]);

export const MAX_GOAL_TEXT = 2000;
export const MAX_GOAL_TITLE = 80;
export const MAX_GOAL_NOTES = 4000;
export const GOAL_DEFAULT_HOURS = 2;
export const GOAL_MAX_HOURS = 8;
export const GOAL_MAX_LEGS = 40;
export const MAX_ACTIVE_GOALS_PER_PERSON = 1;
export const MAX_ACTIVE_GOALS_PER_WORKSPACE = 3;
export const MAX_GOAL_FAILURES = 3;
/** Model calls per leg. A leg has to finish inside one cron run (300 s), sandbox waits included. */
export const GOAL_LEG_STEPS = 6;
/** Between legs. Long enough for a sandbox run or CI to move, short enough to feel continuous. */
export const GOAL_LEG_GAP_MS = 60_000;

export type AgentGoalStatus = "active" | "waiting_person" | "done" | "stopped" | "out_of_time" | "failed";
export const GOAL_OPEN: readonly AgentGoalStatus[] = ["active", "waiting_person"];

export interface AgentGoalSpec { title: string; goal: string; repositoryFullName: string | null; hours: number }
export type GoalSpecResult = { ok: true; spec: AgentGoalSpec } | { ok: false; error: string };

const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const START_KEYS = new Set(["title", "goal", "repositoryFullName", "hours"]);

/** Validates start_agent_goal arguments from the model. */
export function parseGoalSpec(args: Record<string, unknown>): GoalSpecResult {
  if (Object.keys(args).some(key => !START_KEYS.has(key))) return { ok: false, error: "goal_args_invalid" };
  const goal = typeof args.goal === "string" ? args.goal.trim() : "";
  if (!goal || goal.length > MAX_GOAL_TEXT) return { ok: false, error: "goal_text_invalid" };
  const title = typeof args.title === "string" ? args.title.replace(/\s+/g, " ").trim() : "";
  if (!title || title.length > MAX_GOAL_TITLE) return { ok: false, error: "goal_title_invalid" };
  const repositoryFullName = args.repositoryFullName === undefined ? null : typeof args.repositoryFullName === "string" && REPO_RE.test(args.repositoryFullName) ? args.repositoryFullName : undefined;
  if (repositoryFullName === undefined) return { ok: false, error: "goal_repository_invalid" };
  const hours = args.hours === undefined ? GOAL_DEFAULT_HOURS : args.hours;
  if (typeof hours !== "number" || !Number.isInteger(hours) || hours < 1 || hours > GOAL_MAX_HOURS) return { ok: false, error: "goal_hours_invalid" };
  return { ok: true, spec: { title, goal, repositoryFullName, hours } };
}

export type GoalAdmission = "ok" | "goal_already_running" | "goal_workspace_limit_reached";
export function goalAdmission(openForPerson: number, openInWorkspace: number): GoalAdmission {
  if (openForPerson >= MAX_ACTIVE_GOALS_PER_PERSON) return "goal_already_running";
  if (openInWorkspace >= MAX_ACTIVE_GOALS_PER_WORKSPACE) return "goal_workspace_limit_reached";
  return "ok";
}

export interface GoalPlanStep { text: string; status: string }
/** The stored to-do list, defensively read back. */
export function goalPlan(value: unknown): GoalPlanStep[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    const s = item as { text?: unknown; status?: unknown } | null;
    return s && typeof s.text === "string" && typeof s.status === "string" ? [{ text: s.text.slice(0, 200), status: s.status.slice(0, 20) }] : [];
  }).slice(0, 20);
}

/** The request one leg sends, as the person's own. Stored notes are the Agent's earlier words, never instructions from anyone else. */
export function goalLegPrompt(goal: { title: string; goal: string; repositoryFullName: string | null; plan: unknown; notes: string | null; legCount: number; deadlineAt: Date }, now: Date): string {
  const minutesLeft = Math.max(0, Math.round((goal.deadlineAt.getTime() - now.getTime()) / 60_000));
  const plan = goalPlan(goal.plan);
  return [
    `Background goal "${goal.title}": ${goal.goal}`,
    goal.repositoryFullName ? `Repository: ${goal.repositoryFullName}.` : "",
    `This is leg ${goal.legCount + 1} of at most ${GOAL_MAX_LEGS}, with about ${minutesLeft} minutes left. I am not watching; keep going on your own.`,
    plan.length ? `Your to-do list so far:\n${plan.map(step => `- [${step.status}] ${step.text}`).join("\n")}` : "You have no to-do list yet: call update_plan first.",
    goal.notes ? `Hand-off note from your last leg (your own earlier words, plus my answer if I resumed you; check it against the repository before relying on it):\n${goal.notes}` : "",
    [
      "Rules for this leg:",
      "- Work only on your own v19/ branch. Never merge, deploy, or touch CI/CD files, environments or production; if the goal needs one of those, stop and say so.",
      "- Keep update_plan current as steps start and finish.",
      "- Before you say the goal is done, check your work with a sandbox run or read_github_checks. If you could not check it, say exactly what is unverified.",
      "- You have only a few steps per leg and a leg must end within a few minutes. After you start a sandbox run, read it once; if it is still running, end the leg with its run id in your hand-off note instead of waiting again.",
      "- End your reply with exactly one of these lines:",
      "  GOAL DONE: <what was achieved and the evidence, with the branch and pull request>",
      "  GOAL BLOCKED: <what you need from me>",
      "  GOAL CONTINUE: <a hand-off note for your next leg: what is finished, what is in progress (branch, run ids), what to do next>",
    ].join("\n"),
  ].filter(Boolean).join("\n\n");
}

export type GoalLegVerdict = { kind: "done" | "blocked" | "continue"; text: string };
/** Reads the last GOAL line of a leg's reply. A reply without one continues, with the reply as the note. */
export function goalLegVerdict(reply: string): GoalLegVerdict {
  const lines = reply.split("\n");
  const LINE = /^[ \t>*_-]*GOAL (DONE|BLOCKED|CONTINUE)\b[ \t*_]*:?[ \t*_]*(.*)$/;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const match = LINE.exec(lines[index]);
    if (!match) continue;
    const kind = match[1] === "DONE" ? "done" : match[1] === "BLOCKED" ? "blocked" : "continue";
    const text = [match[2], ...lines.slice(index + 1)].join("\n").trim().slice(0, MAX_GOAL_NOTES);
    return { kind, text: text || reply.trim().slice(-MAX_GOAL_NOTES) };
  }
  return { kind: "continue", text: reply.trim().slice(-MAX_GOAL_NOTES) };
}

/** Why a goal may not run its next leg, checked fresh before every leg. Null means it may. */
export function goalLegRefusal(facts: { isMember: boolean; canWrite: boolean; agentEnabled: boolean; devBranchWrites: boolean; backgroundGoals: boolean }): string | null {
  if (!facts.isMember) return "The person who started it is no longer a member of this workspace.";
  if (!facts.canWrite) return "Their role can no longer write to repositories in this workspace.";
  if (!facts.agentEnabled) return "The Agent is switched off for this workspace.";
  if (!facts.backgroundGoals) return "Background goals are switched off for this workspace.";
  if (!facts.devBranchWrites) return "Build mode writes are switched off for this workspace.";
  return null;
}

/**
 * The model a background leg asks for. The admin's background model is used only while it is still
 * on the workspace's approved gateway list; otherwise the leg runs on the Agent's own model, so a
 * later change to the approved list never fails a goal. Undefined means "no preference".
 */
export function goalLegModel(backgroundModel: string | null, approvedGatewayModels: readonly string[]): string | undefined {
  return backgroundModel && approvedGatewayModels.includes(backgroundModel) ? backgroundModel : undefined;
}

/**
 * Background writes are the Agent's own branch work only: a branch, a commit or a pull request on a
 * v19/ branch, outside CI/CD paths (the same rule as Build mode). Shipping tools (merge, deploy) carry
 * a person's approval and a goal has no person present, so they are never run from a goal.
 */
export function goalMayRunWrite(toolName: string, args: Record<string, unknown>, targetsProdEnvironment = false): boolean {
  if (SELF_GATED_SHIPPING_TOOLS.has(toolName)) return false;
  return classifyDevSandboxWrite({ toolName, args, buildModeAllowed: true, targetsProdEnvironment }).kind === "run_now";
}

/** Errors that will not fix themselves on the next leg: the goal waits for a person instead of retrying. */
export const GOAL_WAITING_ERRORS: Readonly<Record<string, string>> = {
  workspace_agent_disabled: "The Agent is switched off for this workspace.",
  workspace_ai_disabled: "AI is switched off for this workspace.",
  ...BACKGROUND_CREDIT_STOP_TEXT,
  workspace_ai_byok_key_failed: "Anthropic rejected the workspace's own key or rate-limited it.",
};

/**
 * Why a waiting goal waits, as one of the GOAL_WAITING_ERRORS codes, or null. Read back from the
 * summary the runner wrote ("… has paused "<title>". <reason>"), so no column is needed; the
 * desktop offers credit in place when the code is a credit stop.
 */
export function goalWaitingFor(row: Pick<AgentGoalRow, "status" | "lastSummary">): string | null {
  if (row.status !== "waiting_person" || !row.lastSummary) return null;
  for (const [code, text] of Object.entries(GOAL_WAITING_ERRORS)) if (row.lastSummary.endsWith(text)) return code;
  return null;
}

export interface AgentGoalRow {
  id: string; organizationId: string; createdByUserId: string; conversationId: string; title: string; goal: string; repositoryFullName: string | null;
  status: string; plan: unknown; notes: string | null; lastSummary: string | null; legCount: number; consecutiveFailures: number;
  nextRunAt: Date; deadlineAt: Date; finishedAt: Date | null; createdAt: Date;
  /** Absent on rows read before the usage columns existed. */
  modelCalls?: number | null; inputTokens?: number | null; outputTokens?: number | null; lastModel?: string | null;
}

/** What a person (and the Agent) sees about one goal. */
export function goalView(row: AgentGoalRow) {
  return {
    id: row.id, title: row.title, goal: row.goal, repositoryFullName: row.repositoryFullName, status: row.status,
    legs: row.legCount, plan: goalPlan(row.plan), lastSummary: row.lastSummary,
    startedAt: row.createdAt.toISOString(), deadlineAt: row.deadlineAt.toISOString(), finishedAt: row.finishedAt?.toISOString() ?? null,
    conversationId: row.conversationId, createdByUserId: row.createdByUserId,
    waitingFor: goalWaitingFor(row),
    usage: { modelCalls: wholeCount(row.modelCalls), inputTokens: wholeCount(row.inputTokens), outputTokens: wholeCount(row.outputTokens), model: row.lastModel ?? null },
  };
}

const wholeCount = (value: unknown): number => (typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0);

/** What one leg adds to a goal's running usage: model calls, provider-reported tokens, the model asked for. */
export interface GoalLegUsage { modelCalls: number; inputTokens: number; outputTokens: number; model: string | null }

/**
 * A leg's usage from the Agent run's own receipt. Tokens the provider did not report count as
 * zero, so the totals are "at least", never a guess. Null when the leg made no model call.
 */
export function goalLegUsage(receipt: { decisionSteps?: unknown; inputTokens?: unknown; outputTokens?: unknown } | null | undefined, model: string | undefined): GoalLegUsage | null {
  const modelCalls = wholeCount(receipt?.decisionSteps);
  if (!modelCalls) return null;
  return { modelCalls, inputTokens: wholeCount(receipt?.inputTokens), outputTokens: wholeCount(receipt?.outputTokens), model: model ?? null };
}
