import { prisma } from "@/lib/db";
import type { CockpitReviewQueue } from "./reviewQueueItems";

export type { CockpitReviewQueue } from "./reviewQueueItems";

async function count(read: () => Promise<number>): Promise<number | undefined> {
  try { return await read(); } catch { return undefined; }
}

/** Reads the five queues; a failed read leaves that count undefined and never blocks the page. */
export async function readReviewQueue(organizationId: string, now = new Date()): Promise<CockpitReviewQueue> {
  const [unexplainedChanges, deployApprovals, agentActions, gatewayRequests, policyChanges] = await Promise.all([
    // Same rule as the Changes page and the desktop app (needsReview): not explained by V19 and not yet reviewed.
    count(() => prisma.observedChange.count({ where: { organizationId, explained: false, acknowledgedAt: null } })),
    count(() => prisma.deployApprovalRequest.count({ where: { organizationId, status: "pending", expiresAt: { gt: now } } })),
    count(() => prisma.agentActionProposal.count({ where: { organizationId, status: "proposed" } })),
    // Emergency changes made while V19 was unreachable wait here for their after-the-fact review too.
    count(() => prisma.agentGatewayRequest.count({ where: { organizationId, status: { in: ["pending", "emergency_unreviewed"] } } })),
    count(() => prisma.policyChangeRequest.count({ where: { organizationId, status: "pending" } })),
  ]);
  return { unexplainedChanges, deployApprovals, agentActions, gatewayRequests, policyChanges };
}
