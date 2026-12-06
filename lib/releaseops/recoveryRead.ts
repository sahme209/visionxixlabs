import "server-only";

import { prisma } from "@/lib/db";
import type { RecoveryData } from "./recovery";

/**
 * Reads what the Recovery picture draws for one workspace: every deployment incident that is still open
 * or was reported in the last 30 days, with its owner, its written updates and the names of the people
 * on it. Read-only. Returns null when the incidents cannot be read; names, owners, updates and release
 * tags each fail on their own and are then left out.
 */
export const RC_DAYS = 30;
const DAY = 86_400_000;

export async function readRecovery(organizationId: string, now: Date = new Date()): Promise<RecoveryData | null> {
  const since = new Date(now.getTime() - RC_DAYS * DAY);
  try {
    const rows = await prisma.deploymentIncident.findMany({
      where: { organizationId, OR: [{ status: { in: ["open", "mitigated"] } }, { reportedAt: { gte: since } }] },
      orderBy: { reportedAt: "desc" }, take: 60,
      select: { id: true, title: true, severity: true, status: true, releaseId: true, summary: true, externalUrl: true, reportedByUserId: true, reportedAt: true, mitigatedByUserId: true, mitigatedAt: true, resolvedByUserId: true, resolvedAt: true },
    });
    if (rows.length === 0) return { incidents: [], days: RC_DAYS, readAt: now.toISOString() };
    const ids = rows.map((r) => r.id);
    const [assignments, updates, releases] = await Promise.all([
      prisma.deploymentIncidentAssignment.findMany({ where: { organizationId, incidentId: { in: ids } }, select: { incidentId: true, ownerUserId: true, updatedAt: true } }).catch(() => []),
      prisma.deploymentIncidentUpdate.findMany({ where: { organizationId, incidentId: { in: ids } }, orderBy: { createdAt: "asc" }, take: 600, select: { incidentId: true, releaseId: true, authorUserId: true, body: true, createdAt: true } }).catch(() => []),
      prisma.release.findMany({ where: { organizationId, id: { in: [...new Set(rows.map((r) => r.releaseId))] } }, select: { id: true, releaseTag: true } }).catch(() => []),
    ]);
    const userIds = [...new Set([...rows.flatMap((r) => [r.reportedByUserId, r.mitigatedByUserId, r.resolvedByUserId]), ...assignments.map((a) => a.ownerUserId), ...updates.map((u) => u.authorUserId)].filter((id): id is string => typeof id === "string" && id.length > 0))];
    const users = userIds.length > 0 ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }).catch(() => []) : [];
    const nameOf = new Map(users.map((u) => [u.id, u.name ?? u.email ?? ""]));
    const who = (id: string | null | undefined) => (id ? nameOf.get(id) || undefined : undefined);
    const owner = new Map(assignments.map((a) => [a.incidentId, a]));
    const tag = new Map(releases.map((r) => [r.id, r.releaseTag]));
    return {
      days: RC_DAYS, readAt: now.toISOString(),
      incidents: rows.map((r) => {
        const a = owner.get(r.id);
        const ownerName = a?.ownerUserId ? who(a.ownerUserId) ?? "A member" : undefined;
        return {
          id: r.id, title: r.title, severity: r.severity, status: r.status, releaseId: r.releaseId, releaseTag: tag.get(r.releaseId) ?? null,
          reportedAt: r.reportedAt.toISOString(), reportedBy: who(r.reportedByUserId),
          mitigatedAt: r.mitigatedAt?.toISOString() ?? null, mitigatedBy: who(r.mitigatedByUserId),
          resolvedAt: r.resolvedAt?.toISOString() ?? null, resolvedBy: who(r.resolvedByUserId),
          owner: ownerName, ownerSetAt: ownerName && a ? a.updatedAt.toISOString() : null,
          summary: r.summary, externalUrl: r.externalUrl,
          // Updates are bound to the incident's recorded release, like everywhere else they are read.
          updates: updates.filter((u) => u.incidentId === r.id && u.releaseId === r.releaseId).map((u) => ({ at: u.createdAt.toISOString(), by: who(u.authorUserId), body: u.body })),
        };
      }),
    };
  } catch {
    return null;
  }
}
