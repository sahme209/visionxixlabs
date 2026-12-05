/**
 * Reads a workspace's pending invitations (IO). An invite makes no membership row until accepted,
 * so these come from the invite audit records, minus members and minus invites voided by a later
 * removal or cancellation (see pendingInvites). Throws when the records cannot be read, so callers
 * decide whether "unknown" means empty or an error.
 */
import { prisma } from "@/lib/db";
import { INVITE_LIFETIME_DAYS, pendingInvites, type PendingInvite } from "@/lib/members/pendingInvites";

export async function readPendingWorkspaceInvites(organizationId: string, now = new Date()): Promise<PendingInvite[]> {
  const since = new Date(now.getTime() - INVITE_LIFETIME_DAYS * 86_400_000);
  const [rows, memberships, voids] = await Promise.all([
    prisma.secureAuditRecord.findMany({ where: { organizationId, action: "members.invite", outcome: "success", occurredAt: { gte: since } }, orderBy: { occurredAt: "desc" }, take: 200, select: { occurredAt: true, detail: true } }),
    prisma.orgMembership.findMany({ where: { organizationId }, take: 500, select: { userId: true } }),
    prisma.auditEvent.findMany({ where: { organizationId, kind: { in: ["member.removed", "invite.revoked"] }, createdAt: { gte: since } }, orderBy: { createdAt: "asc" }, take: 200, select: { subjectId: true, createdAt: true } }),
  ]);
  const users = memberships.length ? await prisma.user.findMany({ where: { id: { in: memberships.map((m) => m.userId) } }, select: { email: true } }) : [];
  const emails = users.map((u) => u.email).filter((e): e is string => Boolean(e));
  return pendingInvites(rows, emails, now, new Map(voids.map((v) => [v.subjectId, v.createdAt] as const)));
}
