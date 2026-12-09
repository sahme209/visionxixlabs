import { prisma } from "@/lib/db";
import type { CockpitReviewQueue } from "./reviewQueueItems";

export type { CockpitReviewQueue } from "./reviewQueueItems";

async function count(read: () => Promise<number>): Promise<number | undefined> {
  try { return await read(); } catch { return undefined; }
}

/** Reads every queue; a failed read leaves that count undefined and never blocks the page. */
export async function readReviewQueue(organizationId: string, now = new Date()): Promise<CockpitReviewQueue> {
  const [unexplainedChanges, deployApprovals, settingsChanges, agentActions, gatewayRequests, policyChanges, batchChanges, tickets, standard, accessRequests] = await Promise.all([
    // Same rule as the Changes page and the desktop app (needsReview): not explained by V19 and not yet reviewed.
    count(() => prisma.observedChange.count({ where: { organizationId, explained: false, acknowledgedAt: null } })),
    // Secret, flag and settings changes reuse deploy approvals under a "change:" pseudo-repository; they are counted on their own.
    count(() => prisma.deployApprovalRequest.count({ where: { organizationId, status: "pending", expiresAt: { gt: now }, NOT: { repositoryFullName: { startsWith: "change:" } } } })),
    count(() => prisma.deployApprovalRequest.count({ where: { organizationId, status: "pending", expiresAt: { gt: now }, repositoryFullName: { startsWith: "change:" } } })),
    count(() => prisma.agentActionProposal.count({ where: { organizationId, status: "proposed" } })),
    // Emergency changes made while V19 was unreachable wait here for their after-the-fact review too.
    count(() => prisma.agentGatewayRequest.count({ where: { organizationId, status: { in: ["pending", "emergency_unreviewed"] } } })),
    count(() => prisma.policyChangeRequest.count({ where: { organizationId, status: "pending" } })),
    count(() => prisma.batchFlowChange.count({ where: { organizationId, status: "pending" } })),
    count(() => prisma.v19ChangeTicket.count({ where: { organizationId, state: "awaiting_approval" } })),
    count(() => prisma.v19StandardChange.count({ where: { organizationId, state: "proposed" } })),
    count(() => prisma.privilegedAccessGrant.count({ where: { organizationId, status: "pending" } })),
  ]);
  // Tickets and standard changes settle on the same page; unknown if either read failed, never a partial count.
  const changeTickets = tickets === undefined || standard === undefined ? undefined : tickets + standard;
  return { unexplainedChanges, deployApprovals, settingsChanges, agentActions, gatewayRequests, policyChanges, batchChanges, changeTickets, accessRequests };
}
