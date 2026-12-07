/**
 * Agent goals: storage and the three goal tools (start, list, manage).
 *
 * IO boundary over AgentGoal. Rules from the pure kernel (goals.ts): one open goal per person and
 * three per workspace; a goal runs as the person who started it; only that person may resume it
 * (it works with their access), while they or a workspace owner or admin may stop it. Every change
 * is audited. Whether background goals are allowed at all is the admin's switch, checked by the
 * decision loop before a goal starts and again before every leg.
 */
import { GOAL_OPEN, MAX_GOAL_NOTES, goalAdmission, goalView, parseGoalSpec, type AgentGoalRow } from "./goals";

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface GoalRepo {
  agentGoal: {
    findMany(args: any): Promise<AgentGoalRow[]>;
    findFirst(args: any): Promise<AgentGoalRow | null>;
    count(args: any): Promise<number>;
    create(args: any): Promise<AgentGoalRow>;
    update(args: any): Promise<AgentGoalRow>;
  };
  agentConversation: { create(args: any): Promise<{ id: string }> };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface GoalActor {
  organizationId: string;
  userId: string;
  /** Workspace role; owners and admins may stop anyone's goal. */
  role: string | null;
}

export type GoalAudit = (event: { kind: string; subjectId: string; summary: string; detailJson?: Record<string, unknown> }) => Promise<void>;
export type GoalToolResult = { ok: true; result: unknown } | { ok: false; error: string };

const MANAGERS = new Set(["owner", "admin"]);
const HOUR_MS = 3_600_000;
const openCounts = async (repo: GoalRepo, actor: GoalActor) => Promise.all([
  repo.agentGoal.count({ where: { organizationId: actor.organizationId, createdByUserId: actor.userId, status: { in: [...GOAL_OPEN] } } }),
  repo.agentGoal.count({ where: { organizationId: actor.organizationId, status: { in: [...GOAL_OPEN] } } }),
]);

export async function listGoals(repo: GoalRepo, actor: GoalActor) {
  const rows = await repo.agentGoal.findMany({
    where: { organizationId: actor.organizationId, ...(MANAGERS.has(actor.role ?? "") ? {} : { createdByUserId: actor.userId }) },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  return rows.map(goalView);
}

export async function startGoal(repo: GoalRepo, actor: GoalActor, args: Record<string, unknown>, audit: GoalAudit, now = new Date()): Promise<GoalToolResult> {
  const parsed = parseGoalSpec(args);
  if (!parsed.ok) return parsed;
  const [mine, workspace] = await openCounts(repo, actor);
  const admission = goalAdmission(mine, workspace);
  if (admission !== "ok") {
    return { ok: false, error: admission === "goal_already_running" ? "goal_already_running: this person already has a goal in progress or waiting for them. Stop it or let it finish first (list_agent_goals)." : "goal_workspace_limit_reached: three goals are already open in this workspace." };
  }
  const { hours, ...spec } = parsed.spec;
  const conversation = await repo.agentConversation.create({ data: { organizationId: actor.organizationId, userId: actor.userId, title: `Goal: ${spec.title}` } });
  const row = await repo.agentGoal.create({
    data: { organizationId: actor.organizationId, createdByUserId: actor.userId, conversationId: conversation.id, ...spec, status: "active", nextRunAt: now, deadlineAt: new Date(now.getTime() + hours * HOUR_MS) },
  });
  await audit({ kind: "agent.goal_started", subjectId: row.id, summary: `Background goal "${spec.title}" started (up to ${hours} h)`, detailJson: { hours, repositoryFullName: spec.repositoryFullName } }).catch(() => undefined);
  return {
    ok: true,
    result: {
      kind: "agent_goal",
      goal: goalView(row),
      note: "It now runs in the background in short legs, a few minutes apart, in its own conversation. The person gets an email when it is done, needs them, or cannot go on. It only writes to its own v19/ branch; it never merges or deploys.",
    },
  };
}

export async function manageGoal(repo: GoalRepo, actor: GoalActor, args: Record<string, unknown>, audit: GoalAudit, now = new Date()): Promise<GoalToolResult> {
  const goalId = typeof args.goalId === "string" ? args.goalId : "";
  const action = args.action;
  const note = args.note === undefined ? "" : typeof args.note === "string" ? args.note.trim() : null;
  if (!goalId || (action !== "stop" && action !== "resume") || note === null || note.length > 1000 || Object.keys(args).some(key => key !== "goalId" && key !== "action" && key !== "note")) return { ok: false, error: "goal_action_invalid" };
  const row = await repo.agentGoal.findFirst({ where: { id: goalId, organizationId: actor.organizationId } });
  if (!row) return { ok: false, error: "goal_not_found" };
  const mine = row.createdByUserId === actor.userId;
  const open = (GOAL_OPEN as readonly string[]).includes(row.status);

  if (action === "stop") {
    if (!mine && !MANAGERS.has(actor.role ?? "")) return { ok: false, error: "goal_not_yours" };
    if (!open) return { ok: false, error: "goal_already_finished" };
    const updated = await repo.agentGoal.update({ where: { id: row.id }, data: { status: "stopped", finishedAt: now, lastSummary: "Stopped by a person." } });
    await audit({ kind: "agent.goal_stopped", subjectId: row.id, summary: `Background goal "${row.title}" stopped by a person` }).catch(() => undefined);
    return { ok: true, result: { kind: "agent_goal", goal: goalView(updated) } };
  }

  // A goal works with its starter's access, so nobody else can set it going again.
  if (!mine) return { ok: false, error: "goal_not_yours" };
  if (row.status === "active") return { ok: false, error: "goal_already_running" };
  if (row.status === "done") return { ok: false, error: "goal_already_finished" };
  if (!open) {
    const [minePeople, workspace] = await openCounts(repo, actor);
    const admission = goalAdmission(minePeople, workspace);
    if (admission !== "ok") return { ok: false, error: admission };
  }
  const notes = note ? `${row.notes ? `${row.notes}\n\n` : ""}My answer when I resumed you: ${note}`.slice(-MAX_GOAL_NOTES) : row.notes;
  // A resumed goal gets at least an hour to work with.
  const deadlineAt = new Date(Math.max(row.deadlineAt.getTime(), now.getTime() + HOUR_MS));
  const updated = await repo.agentGoal.update({
    where: { id: row.id },
    data: { status: "active", finishedAt: null, consecutiveFailures: 0, nextRunAt: now, notes, deadlineAt },
  });
  await audit({ kind: "agent.goal_resumed", subjectId: row.id, summary: `Background goal "${row.title}" resumed by the person who started it`, detailJson: { withNote: Boolean(note) } }).catch(() => undefined);
  return { ok: true, result: { kind: "agent_goal", goal: goalView(updated) } };
}

/** Runs one goal tool for the person in the conversation. */
export async function executeGoalTool(repo: GoalRepo, actor: GoalActor, toolName: string, args: Record<string, unknown>, audit: GoalAudit): Promise<GoalToolResult> {
  try {
    if (toolName === "list_agent_goals") return { ok: true, result: { kind: "agent_goals", goals: await listGoals(repo, actor) } };
    if (toolName === "start_agent_goal") return await startGoal(repo, actor, args, audit);
    if (toolName === "manage_agent_goal") return await manageGoal(repo, actor, args, audit);
    return { ok: false, error: "unknown_goal_tool" };
  } catch {
    return { ok: false, error: "goals_unavailable" };
  }
}
