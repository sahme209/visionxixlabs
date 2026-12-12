/** Pure: safe to import from client components (no database access). */
/**
 * What is waiting for a person's review in this workspace, for the bell in the cockpit's top bar.
 * Each count is undefined when it could not be read, so the bell shows nothing rather than a
 * misleading 0. These are workspace-wide queues (the cockpit's Governance page lists them), not a
 * per-person inbox. Every V19 service that asks a person to decide something adds its queue here, so
 * there is one place to look whichever service asked.
 */
export interface CockpitReviewQueue {
  /** Production changes found in cloud audit logs that no V19 deploy explains and nobody has reviewed. */
  unexplainedChanges?: number;
  /** Deploys waiting for approval. */
  deployApprovals?: number;
  /** Pull request merges (and V19 Code merge-rule exceptions) waiting for approval. */
  mergeApprovals?: number;
  /** Emergency bypasses waiting for a second person. */
  bypassApprovals?: number;
  /** Secret, flag and other settings changes (V19 Secrets, V19 Flags, /api/v1/changes) waiting for approval: same rules as deploys. */
  settingsChanges?: number;
  /** V19 Batch flow definition changes waiting for someone other than their author. */
  batchChanges?: number;
  /** Deploy process release runs paused at a manual intervention, waiting for a person to continue or stop them. */
  releasePauses?: number;
  /** V19 change tickets and proposed standard changes waiting for an approver. */
  changeTickets?: number;
  /** Privileged access requests waiting for a decision. */
  accessRequests?: number;
  /**
   * Security alerts of the last 30 days nobody has checked yet (Settings → Security → Security alerts).
   * Read only for owners and admins, because only they can see and check alerts; left out for everyone else.
   */
  securityAlerts?: number;
  /** Of those, how many are high. Only meaningful when securityAlerts is set. */
  securityAlertsHigh?: number;
  agentActions?: number;
  gatewayRequests?: number;
  policyChanges?: number;
}

export type CockpitReviewKey = Exclude<keyof CockpitReviewQueue, "securityAlertsHigh">;
export interface CockpitReviewItem { key: CockpitReviewKey; count: number; label: string; href: string }

/** Where an owner or admin checks security alerts (SectionTabs opens the Security tab for the anchor). */
export const SECURITY_ALERTS_HREF = "/control/settings?section=security#security-alerts";

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Pure: turns counts into the rows the bell lists, in the order people should look at them. */
export function reviewQueueItems(queue: CockpitReviewQueue | undefined): CockpitReviewItem[] {
  if (!queue) return [];
  const rows: CockpitReviewItem[] = [];
  // First: a change nobody approved is already live in production, everything else is still waiting to happen.
  if (queue.unexplainedChanges) rows.push({ key: "unexplainedChanges", count: queue.unexplainedChanges, href: "/control/changes", label: plural(queue.unexplainedChanges, "production change nobody approved", "production changes nobody approved") });
  // A sensitive change someone already made, so it comes right after production changes nobody approved.
  if (queue.securityAlerts) {
    const high = queue.securityAlertsHigh ? `, ${queue.securityAlertsHigh} high` : "";
    rows.push({ key: "securityAlerts", count: queue.securityAlerts, href: SECURITY_ALERTS_HREF, label: `${plural(queue.securityAlerts, "security alert to check", "security alerts to check")}${high}` });
  }
  if (queue.deployApprovals) rows.push({ key: "deployApprovals", count: queue.deployApprovals, href: "/control/governance", label: plural(queue.deployApprovals, "deploy approval waiting", "deploy approvals waiting") });
  if (queue.bypassApprovals) rows.push({ key: "bypassApprovals", count: queue.bypassApprovals, href: "/control/governance", label: plural(queue.bypassApprovals, "emergency bypass waiting", "emergency bypasses waiting") });
  if (queue.mergeApprovals) rows.push({ key: "mergeApprovals", count: queue.mergeApprovals, href: "/control/governance", label: plural(queue.mergeApprovals, "merge approval waiting", "merge approvals waiting") });
  // A release run holding mid-deploy: steps before it already ran, so it comes right after deploy approvals.
  if (queue.releasePauses) rows.push({ key: "releasePauses", count: queue.releasePauses, href: "/control/processes?tab=releases", label: plural(queue.releasePauses, "release paused for a person", "releases paused for a person") });
  if (queue.settingsChanges) rows.push({ key: "settingsChanges", count: queue.settingsChanges, href: "/control/governance", label: plural(queue.settingsChanges, "secret or flag change to approve", "secret or flag changes to approve") });
  if (queue.accessRequests) rows.push({ key: "accessRequests", count: queue.accessRequests, href: "/control/access?tab=decide", label: plural(queue.accessRequests, "access request to decide", "access requests to decide") });
  if (queue.changeTickets) rows.push({ key: "changeTickets", count: queue.changeTickets, href: "/control/tickets", label: plural(queue.changeTickets, "change ticket to approve", "change tickets to approve") });
  if (queue.batchChanges) rows.push({ key: "batchChanges", count: queue.batchChanges, href: "/control/batch", label: plural(queue.batchChanges, "batch flow change to approve", "batch flow changes to approve") });
  if (queue.agentActions) rows.push({ key: "agentActions", count: queue.agentActions, href: "/control/governance", label: plural(queue.agentActions, "agent action to review", "agent actions to review") });
  if (queue.gatewayRequests) rows.push({ key: "gatewayRequests", count: queue.gatewayRequests, href: "/control/agent-gateway", label: plural(queue.gatewayRequests, "agent gateway request", "agent gateway requests") });
  if (queue.policyChanges) rows.push({ key: "policyChanges", count: queue.policyChanges, href: "/control/governance", label: plural(queue.policyChanges, "policy change to approve", "policy changes to approve") });
  return rows;
}


/** Pure: how many waiting items each page holds, so the tab row can show a count on the tab that settles them. */
export function reviewCountsByHref(items: readonly CockpitReviewItem[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) counts[item.href] = (counts[item.href] ?? 0) + item.count;
  return counts;
}
