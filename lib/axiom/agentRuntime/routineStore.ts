/**
 * Agent routines — storage and the three routine tools (list, create, manage).
 *
 * IO boundary over AgentRoutine. Rules from the pure kernel (routines.ts):
 * at most MAX_ROUTINES_PER_WORKSPACE active routines per workspace; a routine
 * runs as its creator; only the creator or a workspace owner/admin may pause,
 * resume or delete it. Every change is audited.
 */
import {
  describeRoutineCadence,
  MAX_ROUTINES_PER_WORKSPACE,
  nextRoutineRunAt,
  parseRoutineSpec,
  type AgentRoutineCadence,
} from "./routines";

export interface AgentRoutineRow {
  id: string;
  organizationId: string;
  createdByUserId: string;
  conversationId: string;
  kind: string;
  name: string;
  instruction: string;
  cadence: string;
  atHour: number;
  atMinute: number;
  dayOfWeek: number;
  timezone: string;
  enabled: boolean;
  nextRunAt: Date;
  lastRunAt: Date | null;
  lastStatus: string | null;
  lastSummary: string | null;
  consecutiveFailures: number;
  runCount: number;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface RoutineRepo {
  agentRoutine: {
    findMany(args: any): Promise<AgentRoutineRow[]>;
    findFirst(args: any): Promise<AgentRoutineRow | null>;
    count(args: any): Promise<number>;
    create(args: any): Promise<AgentRoutineRow>;
    update(args: any): Promise<AgentRoutineRow>;
    delete(args: any): Promise<unknown>;
  };
  agentConversation: { create(args: any): Promise<{ id: string }> };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface RoutineActor {
  organizationId: string;
  userId: string;
  /** Workspace role; owners and admins may manage anyone's routine. */
  role: string | null;
}

export type RoutineAudit = (event: { kind: string; subjectId: string; summary: string; detailJson?: Record<string, unknown> }) => Promise<void>;

export type RoutineToolResult = { ok: true; result: unknown } | { ok: false; error: string };

/** What a person (and the Agent) sees about one routine. */
export function routineView(row: AgentRoutineRow) {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    instruction: row.instruction,
    when: describeRoutineCadence({ cadence: row.cadence as AgentRoutineCadence, atHour: row.atHour, atMinute: row.atMinute, dayOfWeek: row.dayOfWeek, timezone: row.timezone }),
    status: row.enabled ? "active" : "paused",
    nextRunAt: row.enabled ? row.nextRunAt.toISOString() : null,
    lastRunAt: row.lastRunAt?.toISOString() ?? null,
    lastResult: row.lastStatus,
    lastSummary: row.lastSummary,
    runs: row.runCount,
    conversationId: row.conversationId,
    createdByUserId: row.createdByUserId,
  };
}

const MANAGERS = new Set(["owner", "admin"]);

export async function listRoutines(repo: RoutineRepo, actor: RoutineActor) {
  const rows = await repo.agentRoutine.findMany({
    where: { organizationId: actor.organizationId, ...(MANAGERS.has(actor.role ?? "") ? {} : { createdByUserId: actor.userId }) },
    orderBy: { createdAt: "desc" },
    take: MAX_ROUTINES_PER_WORKSPACE * 2,
  });
  return rows.map(routineView);
}

export async function createRoutine(repo: RoutineRepo, actor: RoutineActor, args: Record<string, unknown>, audit: RoutineAudit, now = new Date()): Promise<RoutineToolResult> {
  const parsed = parseRoutineSpec(args);
  if (!parsed.ok) return parsed;
  const active = await repo.agentRoutine.count({ where: { organizationId: actor.organizationId, enabled: true } });
  if (active >= MAX_ROUTINES_PER_WORKSPACE) return { ok: false, error: "routine_limit_reached" };
  const spec = parsed.spec;
  const conversation = await repo.agentConversation.create({ data: { organizationId: actor.organizationId, userId: actor.userId, title: `Routine: ${spec.name}` } });
  const row = await repo.agentRoutine.create({
    data: {
      organizationId: actor.organizationId,
      createdByUserId: actor.userId,
      conversationId: conversation.id,
      ...spec,
      nextRunAt: nextRoutineRunAt(spec, now),
    },
  });
  await audit({ kind: "agent.routine_created", subjectId: row.id, summary: `Routine "${spec.name}" set up (${spec.kind}, ${describeRoutineCadence(spec)})`, detailJson: { kind: spec.kind, cadence: spec.cadence, timezone: spec.timezone } }).catch(() => undefined);
  return { ok: true, result: { kind: "agent_routine", routine: routineView(row) } };
}

export async function manageRoutine(repo: RoutineRepo, actor: RoutineActor, args: Record<string, unknown>, audit: RoutineAudit, now = new Date()): Promise<RoutineToolResult> {
  const routineId = typeof args.routineId === "string" ? args.routineId : "";
  const action = args.action;
  if (!routineId || (action !== "pause" && action !== "resume" && action !== "delete")) return { ok: false, error: "routine_action_invalid" };
  const row = await repo.agentRoutine.findFirst({ where: { id: routineId, organizationId: actor.organizationId } });
  if (!row) return { ok: false, error: "routine_not_found" };
  if (row.createdByUserId !== actor.userId && !MANAGERS.has(actor.role ?? "")) return { ok: false, error: "routine_not_yours" };
  if (action === "delete") {
    await repo.agentRoutine.delete({ where: { id: row.id } });
    await audit({ kind: "agent.routine_deleted", subjectId: row.id, summary: `Routine "${row.name}" deleted` }).catch(() => undefined);
    return { ok: true, result: { kind: "agent_routine_deleted", id: row.id, name: row.name } };
  }
  if (action === "resume") {
    const active = await repo.agentRoutine.count({ where: { organizationId: actor.organizationId, enabled: true } });
    if (!row.enabled && active >= MAX_ROUTINES_PER_WORKSPACE) return { ok: false, error: "routine_limit_reached" };
  }
  const enabled = action === "resume";
  const updated = await repo.agentRoutine.update({
    where: { id: row.id },
    data: enabled
      ? { enabled: true, consecutiveFailures: 0, nextRunAt: nextRoutineRunAt({ cadence: row.cadence as AgentRoutineCadence, atHour: row.atHour, atMinute: row.atMinute, dayOfWeek: row.dayOfWeek, timezone: row.timezone }, now) }
      : { enabled: false },
  });
  await audit({ kind: enabled ? "agent.routine_resumed" : "agent.routine_paused", subjectId: row.id, summary: `Routine "${row.name}" ${enabled ? "resumed" : "paused"}` }).catch(() => undefined);
  return { ok: true, result: { kind: "agent_routine", routine: routineView(updated) } };
}

/** Runs one routine tool for the person in the conversation. */
export async function executeRoutineTool(repo: RoutineRepo, actor: RoutineActor, toolName: string, args: Record<string, unknown>, audit: RoutineAudit): Promise<RoutineToolResult> {
  try {
    if (toolName === "list_agent_routines") return { ok: true, result: { kind: "agent_routines", routines: await listRoutines(repo, actor) } };
    if (toolName === "create_agent_routine") return await createRoutine(repo, actor, args, audit);
    if (toolName === "manage_agent_routine") return await manageRoutine(repo, actor, args, audit);
    return { ok: false, error: "unknown_routine_tool" };
  } catch {
    return { ok: false, error: "routines_unavailable" };
  }
}
