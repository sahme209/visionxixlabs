import { prisma } from "@/lib/db";
import type { CockpitReviewQueue } from "./reviewQueueItems";

export type { CockpitReviewQueue } from "./reviewQueueItems";

async function count(read: () => Promise<number>): Promise<number | undefined> {
  try { return await read(); } catch { return undefined; }
}

/** Reads the four queues; a failed read leaves that count undefined and never blocks the page. */
export async function readReviewQueue(organizationId: string, now = new Date()): Promise<CockpitReviewQueue> {
  const [deployApprovals, agentActions, gatewayRequests, policyChanges] = await Promise.all([
    count(() => prisma.deployApprovalRequest.count({ where: { organizationId, status: "pending", expiresAt: { gt: now } } })),
    count(() => prisma.agentActionProposal.count({ where: { organizationId, status: "proposed" } })),
    count(() => prisma.agentGatewayRequest.count({ where: { organizationId, status: "pending" } })),
    count(() => prisma.policyChangeRequest.count({ where: { organizationId, status: "pending" } })),
  ]);
  return { deployApprovals, agentActions, gatewayRequests, policyChanges };
}
