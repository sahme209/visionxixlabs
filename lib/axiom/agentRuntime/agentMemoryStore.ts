/**
 * Agent memory IO: list, save and forget the person's memories (see agentMemory.ts).
 * A memory belongs to one person in one workspace; only that person can see or
 * change it. Saves and removals are audited with the memory's id, never its text.
 */
import { isDuplicateMemory, MAX_MEMORIES_PER_PERSON, parseMemoryText } from "./agentMemory";

export interface AgentMemoryRow { id: string; organizationId: string; userId: string; text: string; createdAt: Date; updatedAt: Date }

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface MemoryRepo {
  agentMemory: {
    findMany(args: any): Promise<AgentMemoryRow[]>;
    findFirst(args: any): Promise<AgentMemoryRow | null>;
    count(args: any): Promise<number>;
    create(args: any): Promise<AgentMemoryRow>;
    delete(args: any): Promise<unknown>;
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface MemoryActor { organizationId: string; userId: string }
export type MemoryAudit = (event: { kind: string; subjectId: string; summary: string }) => Promise<void>;
export type MemoryToolResult = { ok: true; result: unknown } | { ok: false; error: string };

export function memoryView(row: AgentMemoryRow) {
  return { id: row.id, text: row.text, savedAt: row.updatedAt.toISOString() };
}

export async function listMemories(repo: MemoryRepo, actor: MemoryActor): Promise<AgentMemoryRow[]> {
  return repo.agentMemory.findMany({ where: { organizationId: actor.organizationId, userId: actor.userId }, orderBy: { updatedAt: "desc" }, take: MAX_MEMORIES_PER_PERSON });
}

export async function saveMemory(repo: MemoryRepo, actor: MemoryActor, args: Record<string, unknown>, audit: MemoryAudit): Promise<MemoryToolResult> {
  const parsed = parseMemoryText(args.text);
  if (!parsed.ok) return parsed;
  const existing = await listMemories(repo, actor);
  if (isDuplicateMemory(parsed.text, existing)) return { ok: true, result: { kind: "agent_memory_saved", alreadyRemembered: true } };
  const count = await repo.agentMemory.count({ where: { organizationId: actor.organizationId, userId: actor.userId } });
  if (count >= MAX_MEMORIES_PER_PERSON) return { ok: false, error: "memory_limit_reached" };
  const row = await repo.agentMemory.create({ data: { organizationId: actor.organizationId, userId: actor.userId, text: parsed.text } });
  await audit({ kind: "agent.memory_saved", subjectId: row.id, summary: "Saved an Agent memory" }).catch(() => undefined);
  return { ok: true, result: { kind: "agent_memory_saved", memory: memoryView(row) } };
}

export async function forgetMemory(repo: MemoryRepo, actor: MemoryActor, memoryId: unknown, audit: MemoryAudit): Promise<MemoryToolResult> {
  if (typeof memoryId !== "string" || !memoryId || memoryId.length > 64) return { ok: false, error: "memory_not_found" };
  const row = await repo.agentMemory.findFirst({ where: { id: memoryId, organizationId: actor.organizationId, userId: actor.userId } });
  if (!row) return { ok: false, error: "memory_not_found" };
  await repo.agentMemory.delete({ where: { id: row.id } });
  await audit({ kind: "agent.memory_forgotten", subjectId: row.id, summary: "Removed an Agent memory" }).catch(() => undefined);
  return { ok: true, result: { kind: "agent_memory_forgotten", memoryId: row.id } };
}

export async function executeMemoryTool(repo: MemoryRepo, actor: MemoryActor, toolName: string, args: Record<string, unknown>, audit: MemoryAudit): Promise<MemoryToolResult> {
  try {
    if (toolName === "list_agent_memory") return { ok: true, result: { kind: "agent_memory", memories: (await listMemories(repo, actor)).map(memoryView) } };
    if (toolName === "save_agent_memory") return await saveMemory(repo, actor, args, audit);
    if (toolName === "forget_agent_memory") return await forgetMemory(repo, actor, args.memoryId, audit);
    return { ok: false, error: "unknown_memory_tool" };
  } catch {
    return { ok: false, error: "memory_unavailable" };
  }
}
