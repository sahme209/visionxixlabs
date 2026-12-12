/**
 * Reads the workspace's signed-in desktop sessions with who each belongs to, in words, and whether
 * they are still a member. Used by GET /api/control/audit-security/sessions and by Workspace health.
 * A name or membership that can't be read stays null (unknown) and is never shown as "left";
 * `membersRead` says whether membership was read at all.
 */
import { prisma } from "@/lib/db";

export interface DesktopSessionRow {
  id: string; userId: string; deviceLabel: string; platform: string | null; desktopVersion: string | null;
  issuedAt: Date; expiresAt: Date; lastSeenAt: Date;
  person: string | null; member: boolean | null;
}

export async function readDesktopSessions(organizationId: string, now = new Date()): Promise<{ sessions: DesktopSessionRow[]; membersRead: boolean }> {
  const sessions = await prisma.desktopSessionRecord.findMany({
    where: { organizationId, revokedAt: null, expiresAt: { gt: now } },
    orderBy: { lastSeenAt: "desc" },
    select: { id: true, userId: true, deviceLabel: true, platform: true, desktopVersion: true, issuedAt: true, expiresAt: true, lastSeenAt: true },
  });
  const userIds = [...new Set(sessions.map((s) => s.userId))];
  const [users, memberships] = await Promise.all([
    Promise.resolve().then(() => prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } })).catch(() => null),
    Promise.resolve().then(() => prisma.orgMembership.findMany({ where: { organizationId, userId: { in: userIds }, acceptedAt: { not: null } }, select: { userId: true } })).catch(() => null),
  ]);
  const nameOf = new Map((users ?? []).map((u) => [u.id, u.name?.trim() || u.email]));
  const members = memberships ? new Set(memberships.map((m) => m.userId)) : null;
  return {
    sessions: sessions.map((s) => ({ ...s, person: nameOf.get(s.userId) ?? null, member: members ? members.has(s.userId) : null })),
    membersRead: members !== null,
  };
}
