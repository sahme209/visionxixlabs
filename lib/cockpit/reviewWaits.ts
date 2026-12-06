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
    rows(() => prisma.deployApprovalRequest.findMany({ where: { organizationId, status: "pending", expiresAt: { gt: now } }, ...oldest, select: { id: true, repositoryFullName: true, kind: true, createdAt: true, expiresAt: true, commitSha: true, requestedBy: true, requiredApprovals: true, approvals: true } })),
    rows(() => prisma.agentActionProposal.findMany({ where: { organizationId, status: "proposed" }, ...oldest, select: { id: true, toolName: true, riskLevel: true, createdAt: true, proposedByUserId: true } })),
    rows(() => prisma.agentGatewayRequest.findMany({ where: { organizationId, status: { in: ["pending", "emergency_unreviewed"] } }, ...oldest, select: { id: true, agentName: true, summary: true, environment: true, status: true, createdAt: true, target: true, riskLevel: true } })),
    rows(() => prisma.policyChangeRequest.findMany({ where: { organizationId, status: "pending" }, ...oldest, select: { id: true, createdAt: true, proposedByUserId: true, loosens: true } })),
  ]);
  // Names for the close-up of one waiting thing; without them the picture still draws.
  const userIds = [...new Set([...(deploys ?? []).map((r) => r.requestedBy), ...(actions ?? []).map((r) => r.proposedByUserId), ...(policies ?? []).map((r) => r.proposedByUserId)].filter((id) => typeof id === "string" && id.length > 0))];
  const users = userIds.length > 0 ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }).catch(() => []) : [];
  const nameOf = new Map(users.map((u) => [u.id, u.name ?? u.email ?? ""]));
  const who = (id: string | null | undefined) => (id ? nameOf.get(id) || undefined : undefined);
  const items: GvItem[] = [];
  const unread: string[] = [];
  if (deploys) deploys.forEach((r) => items.push({ id: `deployApprovals:${r.id}`, sector: "deployApprovals", title: `Approve a ${words(r.kind)} of ${r.repositoryFullName}`, since: r.createdAt.toISOString(), by: who(r.requestedBy), expiresAt: r.expiresAt.toISOString(),
    facts: [{ label: "Commit", value: r.commitSha.slice(0, 12), mono: true }, { label: "Approvals", value: `${Array.isArray(r.approvals) ? r.approvals.length : 0} of ${r.requiredApprovals}` }],
  }));
  else unread.push("deployApprovals");
  if (actions) actions.forEach((r) => items.push({ id: `agentActions:${r.id}`, sector: "agentActions", title: `Agent asks to run ${words(r.toolName)}`, detail: `${r.riskLevel} risk`, since: r.createdAt.toISOString(), by: who(r.proposedByUserId) }));
  else unread.push("agentActions");
  if (gateway) gateway.forEach((r) => items.push({ id: `gatewayRequests:${r.id}`, sector: "gatewayRequests", title: `${r.agentName} asks to ${r.summary}`.slice(0, 140), detail: r.status === "emergency_unreviewed" ? `${r.environment}, emergency change to review` : r.environment, since: r.createdAt.toISOString(), by: r.agentName,
    facts: [{ label: "Environment", value: r.environment }, { label: "Target", value: r.target.slice(0, 120) }, { label: "Risk", value: words(r.riskLevel) }],
  }));
  else unread.push("gatewayRequests");
  if (policies) policies.forEach((r) => items.push({ id: `policyChanges:${r.id}`, sector: "policyChanges", title: "A policy change waits for a second admin", since: r.createdAt.toISOString(), by: who(r.proposedByUserId),
    facts: [{ label: "Effect", value: r.loosens ? "Loosens the rules" : "Tightens or keeps the rules" }],
  }));
  else unread.push("policyChanges");
  return { items, unread };
}
