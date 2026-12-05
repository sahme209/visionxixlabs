/** Pure: safe to import from client components (no database access). */
/**
 * What is waiting for a person's review in this workspace, for the bell in the cockpit's top bar.
 * Each count is undefined when it could not be read, so the bell shows nothing rather than a
 * misleading 0. These are workspace-wide queues (the cockpit's Governance page lists them), not a
 * per-person inbox.
 */
export interface CockpitReviewQueue {
  deployApprovals?: number;
  agentActions?: number;
  gatewayRequests?: number;
  policyChanges?: number;
}

export interface CockpitReviewItem { key: keyof CockpitReviewQueue; count: number; label: string; href: string }

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Pure: turns counts into the rows the bell lists, in the order people should look at them. */
export function reviewQueueItems(queue: CockpitReviewQueue | undefined): CockpitReviewItem[] {
  if (!queue) return [];
  const rows: CockpitReviewItem[] = [];
  if (queue.deployApprovals) rows.push({ key: "deployApprovals", count: queue.deployApprovals, href: "/control/governance", label: plural(queue.deployApprovals, "deploy approval waiting", "deploy approvals waiting") });
  if (queue.agentActions) rows.push({ key: "agentActions", count: queue.agentActions, href: "/control/governance", label: plural(queue.agentActions, "agent action to review", "agent actions to review") });
  if (queue.gatewayRequests) rows.push({ key: "gatewayRequests", count: queue.gatewayRequests, href: "/control/agent-gateway", label: plural(queue.gatewayRequests, "agent gateway request", "agent gateway requests") });
  if (queue.policyChanges) rows.push({ key: "policyChanges", count: queue.policyChanges, href: "/control/governance", label: plural(queue.policyChanges, "policy change to approve", "policy changes to approve") });
  return rows;
}

