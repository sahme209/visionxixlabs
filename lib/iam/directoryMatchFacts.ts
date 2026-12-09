/**
 * Reads what lib/iam/directoryMatch.ts compares: the workspace's SCIM-provisioned identities and groups.
 * Null when either can't be read, so the page says nothing rather than a wrong "all match".
 */
import { prisma } from "@/lib/db";
import type { DmGroup, DmIdentity } from "@/lib/iam/directoryMatch";

export async function readDirectoryFacts(orgId: string): Promise<{ identities: DmIdentity[]; groups: DmGroup[] } | null> {
  try {
    const [identities, groups] = await Promise.all([
      prisma.scimProvisionedIdentity.findMany({
        where: { organizationId: orgId },
        select: { id: true, email: true, scimActive: true, deprovisionedAt: true, deletedAt: true },
        take: 5000,
      }),
      prisma.scimGroup.findMany({ where: { organizationId: orgId }, select: { displayName: true, memberIds: true, mappedRole: true }, take: 500 }),
    ]);
    return {
      identities: identities.map((i) => ({ id: i.id, email: i.email, active: i.scimActive && !i.deletedAt, deprovisionedAt: (i.deprovisionedAt ?? i.deletedAt)?.toISOString() ?? null })),
      groups: groups.map((g) => ({ displayName: g.displayName, memberIds: g.memberIds, mappedRole: g.mappedRole })),
    };
  } catch {
    return null;
  }
}
