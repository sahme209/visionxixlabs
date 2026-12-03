import "server-only";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { PERSONAL_WORKSPACE_NAME } from "@/lib/workspace/workspaceUse";

export { normalizeWorkspaceName, WORKSPACE_NAME_MAX } from "@/lib/workspace/workspaceUse";

/** Names for these workspaces, saying whether the lookup worked (so "no name" is distinguishable from "couldn't check"). */
export async function readWorkspaceNamesChecked(organizationIds: readonly string[]): Promise<{ ok: boolean; names: Map<string, string> }> {
  if (!organizationIds.length) return { ok: true, names: new Map() };
  try {
    const rows = await prisma.workspaceProfile.findMany({ where: { organizationId: { in: [...new Set(organizationIds)] } }, select: { organizationId: true, name: true } });
    return { ok: true, names: new Map(rows.map((r) => [r.organizationId, r.name])) };
  } catch {
    return { ok: false, names: new Map() };
  }
}

/** Names for these workspaces; missing ones are simply absent. Never throws. */
export async function readWorkspaceNames(organizationIds: readonly string[]): Promise<Map<string, string>> {
  return (await readWorkspaceNamesChecked(organizationIds)).names;
}

/** The label for a workspace: its name, else PERSONAL_WORKSPACE_NAME or a short fallback. */
export function workspaceDisplayLabel(organizationId: string, names: Map<string, string>, personalId?: string): string {
  return names.get(organizationId) ?? (organizationId === personalId ? PERSONAL_WORKSPACE_NAME : `Shared workspace · ${organizationId.slice(-8)}`);
}

/**
 * Names a workspace from the sign-up choice, only if it has no name yet (never overwrites a
 * name an owner set). Audited. Best-effort: never throws, returns whether a name was saved.
 */
export async function nameWorkspaceAtSignup(input: { organizationId: string; userId: string; name: string }): Promise<boolean> {
  try {
    const existing = await prisma.workspaceProfile.findUnique({ where: { organizationId: input.organizationId }, select: { name: true } });
    if (existing) return false;
    await prisma.workspaceProfile.create({ data: { organizationId: input.organizationId, name: input.name, updatedBy: input.userId } });
  } catch {
    return false;
  }
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: input.organizationId, kind: "workspace.renamed", subjectKind: "workspace", subjectId: input.organizationId, summary: `Named the workspace ${input.name} at sign-up`, actorUserId: input.userId, detailJson: { before: null, after: input.name } }).catch(() => undefined);
  return true;
}
