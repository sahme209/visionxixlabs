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
 * Two workspaces with the same label (two people's "Personal workspace") are told apart by their
 * owner's name: "Personal workspace · Samir Ahmed". The viewer's own personal workspace keeps its label.
 */
export function distinctWorkspaceLabels<T extends { id: string; label: string }>(options: ReadonlyArray<T>, ownerNames: ReadonlyMap<string, string>, personalId?: string): T[] {
  const count = new Map<string, number>();
  for (const o of options) count.set(o.label, (count.get(o.label) ?? 0) + 1);
  return options.map((o) => {
    if ((count.get(o.label) ?? 0) < 2 || o.id === personalId) return o;
    const owner = ownerNames.get(o.id);
    return { ...o, label: owner ? `${o.label} · ${owner}` : `${o.label} · ${o.id.slice(-6)}` };
  });
}

/** Owner names for workspaces (first accepted owner), for telling same-named workspaces apart. Best-effort. */
export async function readWorkspaceOwnerNames(organizationIds: ReadonlyArray<string>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!organizationIds.length) return out;
  try {
    const owners = await prisma.orgMembership.findMany({ where: { organizationId: { in: [...organizationIds] }, role: "owner", acceptedAt: { not: null } }, select: { organizationId: true, userId: true }, orderBy: { createdAt: "asc" }, take: 200 });
    const users = await prisma.user.findMany({ where: { id: { in: owners.map((o) => o.userId) } }, select: { id: true, name: true, email: true } });
    for (const o of owners) {
      if (out.has(o.organizationId)) continue;
      const u = users.find((x) => x.id === o.userId);
      const label = u?.name?.trim() || u?.email?.trim();
      if (label) out.set(o.organizationId, label);
    }
  } catch { /* best-effort: same-named workspaces fall back to a short id */ }
  return out;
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
