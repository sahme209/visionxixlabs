/**
 * Reads what lib/iam/customRoleHealth.ts judges: the workspace's custom roles, joined with the members
 * the Members page already read. Never throws: roles unreadable → null, and the panel is hidden rather
 * than calling anyone's role missing.
 */
import { prisma } from "@/lib/db";
import type { CrhFacts, CrhMember } from "@/lib/iam/customRoleHealth";

export async function readCustomRoleHealthFacts(orgId: string, members: CrhMember[]): Promise<CrhFacts | null> {
  try {
    const roles = await prisma.workspaceCustomRole.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, removedCapabilities: true }, take: 200 });
    return { roles: roles.map((r) => ({ id: r.id, name: r.name, removed: r.removedCapabilities })), members };
  } catch {
    return null;
  }
}
