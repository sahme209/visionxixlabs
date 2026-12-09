import "server-only";

import { prisma } from "@/lib/db";
import { PENDING_LAPSE_MS } from "./privilegedAccess";
import type { PahFacts } from "./privilegedAccessHealth";

/**
 * Facts for privileged access health (lib/iam/privilegedAccessHealth.ts). Never throws: null when
 * anything can't be read (the panel is then hidden, never shown as fine). Counts only; no reasons,
 * tickets or names leave this file.
 */
export async function readPrivilegedAccessHealthFacts(organizationId: string, now = new Date()): Promise<PahFacts | null> {
  try {
    const [breakGlass, pending, openReviews, lastCompleted, schedule, policy, standing, members] = await Promise.all([
      prisma.privilegedAccessGrant.findMany({
        where: { organizationId, breakGlass: true, activatedAt: { not: null }, reviewedAt: null, status: { notIn: ["pending", "denied", "cancelled"] } },
        select: { activatedAt: true, endedAt: true, expiresAt: true }, take: 200,
      }),
      prisma.privilegedAccessGrant.findMany({
        where: { organizationId, status: "pending", requestedAt: { gt: new Date(now.getTime() - PENDING_LAPSE_MS) } },
        select: { requestedAt: true }, take: 200,
      }),
      prisma.accessReviewCampaign.findMany({ where: { organizationId, status: "open" }, select: { id: true, name: true, dueAt: true }, take: 20 }),
      prisma.accessReviewCampaign.findFirst({ where: { organizationId, status: "completed" }, orderBy: { completedAt: "desc" }, select: { completedAt: true } }),
      prisma.accessReviewSchedule.findUnique({ where: { organizationId }, select: { enabled: true, cadence: true, nextRunAt: true, lastStatus: true } }),
      prisma.privilegedAccessPolicy.findUnique({ where: { organizationId }, select: { enabled: true } }),
      prisma.orgMembership.count({ where: { organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin"] } } }),
      prisma.orgMembership.count({ where: { organizationId, acceptedAt: { not: null } } }),
    ]);
    const undecided = await Promise.all(openReviews.map((r) => prisma.accessReviewItem.count({ where: { campaignId: r.id, decision: "pending" } })));
    return {
      breakGlassUnreviewed: breakGlass.map((g) => ({
        startedAt: g.activatedAt!,
        endedAt: g.endedAt ?? (g.expiresAt && g.expiresAt.getTime() <= now.getTime() ? g.expiresAt : null),
      })),
      pendingRequests: pending.map((p) => p.requestedAt),
      openReviews: openReviews.map((r, i) => ({ name: r.name, dueAt: r.dueAt, undecided: undecided[i] })),
      lastCompletedReviewAt: lastCompleted?.completedAt ?? null,
      schedule,
      policyEnabled: policy?.enabled ?? false,
      standing,
      members,
    };
  } catch {
    return null;
  }
}
