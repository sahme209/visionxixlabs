/**
 * Stored App control playbooks: tasks a person taught the Agent by doing them once in the
 * desktop app. Every read revalidates the steps, so a playbook saved before a control was added
 * to the blocked list can never be run against it.
 */
import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/prismaClient";
import { parseAppControlPlan, type AppControlPlan, type AppPlaybook } from "./appControl";

export const MAX_PLAYBOOKS_PER_WORKSPACE = 50;
const PROMPT_PLAYBOOKS = 20;

function toPlaybook(row: { id: string; name: string; description: string; stepsJson: unknown }): AppPlaybook | null {
  const parsed = parseAppControlPlan({ summary: row.name, steps: row.stepsJson });
  return parsed.ok ? { id: row.id, name: row.name, description: row.description, plan: parsed.plan } : null;
}

/** Latest playbooks for a workspace. Empty when storage is unavailable (e.g. before the migration). */
export async function listAgentPlaybooks(organizationId: string, take = PROMPT_PLAYBOOKS): Promise<AppPlaybook[]> {
  try {
    const rows = await prisma.agentPlaybook.findMany({ where: { organizationId }, orderBy: { updatedAt: "desc" }, take, select: { id: true, name: true, description: true, stepsJson: true } });
    return rows.map(toPlaybook).filter((playbook): playbook is AppPlaybook => playbook !== null);
  } catch {
    return [];
  }
}

export type SavePlaybookResult = { ok: true; playbook: AppPlaybook } | { ok: false; error: "playbook_limit_reached" | "playbook_name_taken" | "playbook_storage_unavailable" };

export async function saveAgentPlaybook(input: { organizationId: string; userId: string; name: string; description: string; plan: AppControlPlan }): Promise<SavePlaybookResult> {
  try {
    const count = await prisma.agentPlaybook.count({ where: { organizationId: input.organizationId } });
    if (count >= MAX_PLAYBOOKS_PER_WORKSPACE) return { ok: false, error: "playbook_limit_reached" };
    const row = await prisma.agentPlaybook.create({
      data: { organizationId: input.organizationId, name: input.name, description: input.description, stepsJson: input.plan.steps as unknown as Prisma.InputJsonValue, createdByUserId: input.userId },
      select: { id: true, name: true, description: true, stepsJson: true },
    });
    const playbook = toPlaybook(row);
    return playbook ? { ok: true, playbook } : { ok: false, error: "playbook_storage_unavailable" };
  } catch (error) {
    if (error && typeof error === "object" && (error as { code?: unknown }).code === "P2002") return { ok: false, error: "playbook_name_taken" };
    return { ok: false, error: "playbook_storage_unavailable" };
  }
}

/** The person who taught a playbook, or a workspace owner or admin, may remove it. */
export async function deleteAgentPlaybook(organizationId: string, id: string, actor: { userId: string; role: string }): Promise<{ deleted: boolean; forbidden?: true; name?: string }> {
  const row = await prisma.agentPlaybook.findFirst({ where: { id, organizationId }, select: { id: true, name: true, createdByUserId: true } });
  if (!row) return { deleted: false };
  if (row.createdByUserId !== actor.userId && actor.role !== "owner" && actor.role !== "admin") return { deleted: false, forbidden: true };
  const result = await prisma.agentPlaybook.deleteMany({ where: { id, organizationId } });
  return { deleted: result.count === 1, name: row.name };
}

export type UpdatePlaybookResult =
  | { ok: true; playbook: AppPlaybook; previousName: string }
  | { ok: false; error: "not_found" | "playbook_owner_required" | "playbook_name_taken" | "playbook_storage_unavailable" };

/** Edits a playbook's name, description and steps. Same people who may remove it may edit it. */
export async function updateAgentPlaybook(input: { organizationId: string; id: string; actor: { userId: string; role: string }; name: string; description: string; plan: AppControlPlan }): Promise<UpdatePlaybookResult> {
  try {
    const row = await prisma.agentPlaybook.findFirst({ where: { id: input.id, organizationId: input.organizationId }, select: { id: true, name: true, createdByUserId: true } });
    if (!row) return { ok: false, error: "not_found" };
    if (row.createdByUserId !== input.actor.userId && input.actor.role !== "owner" && input.actor.role !== "admin") return { ok: false, error: "playbook_owner_required" };
    const result = await prisma.agentPlaybook.updateMany({
      where: { id: input.id, organizationId: input.organizationId },
      data: { name: input.name, description: input.description, stepsJson: input.plan.steps as unknown as Prisma.InputJsonValue },
    });
    if (result.count !== 1) return { ok: false, error: "not_found" };
    const playbook = toPlaybook({ id: row.id, name: input.name, description: input.description, stepsJson: input.plan.steps });
    return playbook ? { ok: true, playbook, previousName: row.name } : { ok: false, error: "playbook_storage_unavailable" };
  } catch (error) {
    if (error && typeof error === "object" && (error as { code?: unknown }).code === "P2002") return { ok: false, error: "playbook_name_taken" };
    return { ok: false, error: "playbook_storage_unavailable" };
  }
}
