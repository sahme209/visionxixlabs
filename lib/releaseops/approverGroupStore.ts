import "server-only";

import { prisma } from "@/lib/db";

/** Accepted workspace members, and which of them are owners or admins. */
export async function readMembership(organizationId: string): Promise<{ accepted: string[]; ownersAndAdmins: string[] }> {
  const rows = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null } }, select: { userId: true, role: true }, take: 2000 });
  return { accepted: rows.map((r) => r.userId), ownersAndAdmins: rows.filter((r) => r.role === "owner" || r.role === "admin").map((r) => r.userId) };
}

/** The group's members, or null when the environment uses owners and admins. Throws when the group is gone. */
export async function readGroupMembers(organizationId: string, approverGroupId: string | null): Promise<string[] | null> {
  if (!approverGroupId) return null;
  const group = await prisma.approverGroup.findFirst({ where: { id: approverGroupId, organizationId }, select: { memberUserIds: true } });
  if (!group) throw new Error("approver_group_missing");
  return group.memberUserIds;
}
