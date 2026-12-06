import "server-only";
import { prisma } from "@/lib/db";
import { buildAccessReviewExport, type AccessReviewExport, type AccessReviewMember } from "./accessReviewBuilder";

export const ACCESS_REVIEW_MEMBER_LIMIT = 5_000;

/**
 * Reads one workspace's members and their latest recorded activity: the newest audit event the
 * person took in this workspace, the newest desktop session check-in for it, or their last browser
 * visit (recorded since 2026-12-06, at most every 15 minutes).
 */
export async function readAccessReview(organizationId: string, now = new Date(), unusedRevokeDays = 90): Promise<AccessReviewExport & { truncated: boolean }> {
  const memberships = await prisma.orgMembership.findMany({
    where: { organizationId },
    orderBy: { createdAt: "asc" },
    take: ACCESS_REVIEW_MEMBER_LIMIT + 1,
    select: { userId: true, role: true, customRoleId: true, acceptedAt: true, createdAt: true, lastActiveAt: true },
  });
  const truncated = memberships.length > ACCESS_REVIEW_MEMBER_LIMIT;
  const list = memberships.slice(0, ACCESS_REVIEW_MEMBER_LIMIT);
  const userIds = list.map((m) => m.userId);
  const [users, audit, desktop] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, name: true } }),
    prisma.auditEvent.groupBy({ by: ["actorUserId"], where: { organizationId, actorUserId: { in: userIds } }, _max: { createdAt: true } }),
    prisma.desktopSessionRecord.groupBy({ by: ["userId"], where: { organizationId, userId: { in: userIds } }, _max: { lastSeenAt: true } }),
  ]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const latest = new Map<string, Date>();
  const bump = (id: string | null, at: Date | null | undefined) => { if (id && at && (!latest.has(id) || at > latest.get(id)!)) latest.set(id, at); };
  for (const a of audit) bump(a.actorUserId, a._max.createdAt);
  for (const d of desktop) bump(d.userId, d._max.lastSeenAt);
  for (const m of list) bump(m.userId, m.lastActiveAt);
  const members: AccessReviewMember[] = list.map((m) => ({
    userId: m.userId,
    email: userById.get(m.userId)?.email ?? "(unknown user)",
    name: userById.get(m.userId)?.name ?? null,
    role: String(m.role),
    customRoleId: m.customRoleId,
    grantedAt: (m.acceptedAt ?? m.createdAt).toISOString(),
    lastActivityAt: latest.get(m.userId)?.toISOString() ?? null,
  }));
  return { ...buildAccessReviewExport(members, now, unusedRevokeDays), truncated };
}
