import { prisma } from "@/lib/db";
import type { GvItem } from "@/lib/needsYou/gravity";

/** Most rows read per queue; the picture draws the longest waits, so the oldest come first. */
export const REVIEW_WAIT_LIMIT = 25;

export interface ReviewWaits { items: GvItem[]; unread: string[] }

async function rows<T>(read: () => Promise<T[]>): Promise<T[] | undefined> {
  try { return await read(); } catch { return undefined; }
}

const words = (value: string) => value.replaceAll("_", " ");

/**
 * Everything waiting for a person's review in this workspace, each with the time it started waiting,
 * for the Gravity picture on Overview. Same four queues and filters as readReviewQueue (the bell).
 * A queue that could not be read is listed in `unread` and never shown as empty.
 */
export async function readReviewWaits(organizationId: string, now = new Date()): Promise<ReviewWaits> {
  const oldest = { orderBy: { createdAt: "asc" as const }, take: REVIEW_WAIT_LIMIT };
  const [deploys, actions, gateway, policies] = await Promise.all([
    rows(() => prisma.deployApprovalRequest.findMany({ where: { organizationId, status: "pending", expiresAt: { gt: now } }, ...oldest, select: { id: true, repositoryFullName: true, kind: true, createdAt: true } })),
    rows(() => prisma.agentActionProposal.findMany({ where: { organizationId, status: "proposed" }, ...oldest, select: { id: true, toolName: true, riskLevel: true, createdAt: true } })),
    rows(() => prisma.agentGatewayRequest.findMany({ where: { organizationId, status: { in: ["pending", "emergency_unreviewed"] } }, ...oldest, select: { id: true, agentName: true, summary: true, environment: true, status: true, createdAt: true } })),
    rows(() => prisma.policyChangeRequest.findMany({ where: { organizationId, status: "pending" }, ...oldest, select: { id: true, createdAt: true } })),
  ]);
  const items: GvItem[] = [];
  const unread: string[] = [];
  if (deploys) deploys.forEach((r) => items.push({ id: `deployApprovals:${r.id}`, sector: "deployApprovals", title: `Approve a ${words(r.kind)} of ${r.repositoryFullName}`, since: r.createdAt.toISOString() }));
  else unread.push("deployApprovals");
  if (actions) actions.forEach((r) => items.push({ id: `agentActions:${r.id}`, sector: "agentActions", title: `Agent asks to run ${words(r.toolName)}`, detail: `${r.riskLevel} risk`, since: r.createdAt.toISOString() }));
  else unread.push("agentActions");
  if (gateway) gateway.forEach((r) => items.push({ id: `gatewayRequests:${r.id}`, sector: "gatewayRequests", title: `${r.agentName} asks to ${r.summary}`.slice(0, 140), detail: r.status === "emergency_unreviewed" ? `${r.environment}, emergency change to review` : r.environment, since: r.createdAt.toISOString() }));
  else unread.push("gatewayRequests");
  if (policies) policies.forEach((r) => items.push({ id: `policyChanges:${r.id}`, sector: "policyChanges", title: "A policy change waits for a second admin", since: r.createdAt.toISOString() }));
  else unread.push("policyChanges");
  return { items, unread };
}
