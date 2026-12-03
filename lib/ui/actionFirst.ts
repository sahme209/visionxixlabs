/**
 * Action-first ordering shared by the desktop app and the web cockpit.
 *
 * Every list that mixes open and finished work shows, in this order: what needs
 * someone now, what is under way, anything else, and finished work last. Items
 * keep their existing order (usually newest first) inside each stage, so this
 * never hides or drops anything; it only moves finished items below open ones.
 */
export type ActionStage = "needs_action" | "in_progress" | "other" | "done";

const rank: Record<ActionStage, number> = { needs_action: 0, in_progress: 1, other: 2, done: 3 };

export function orderActionFirst<T>(items: readonly T[], stage: (item: T) => ActionStage): T[] {
  return items
    .map((item, index) => ({ item, index, rank: rank[stage(item)] }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(entry => entry.item);
}

/** Planned release requests: blocked, waiting on review or approved (ready to deploy) first, drafts next, closed last. */
export function releaseRequestStage(release: { status: string; attention?: boolean }): ActionStage {
  if (release.status === "closed") return "done";
  if (release.attention || release.status === "submitted" || release.status === "approved") return "needs_action";
  if (release.status === "draft") return "in_progress";
  return "other";
}

/** A requester's own deploy approvals: approved (ready to deploy) first, then waiting, then decided or lapsed. */
export function deployApprovalStage(request: { status: string }): ActionStage {
  if (request.status === "approved") return "needs_action";
  if (request.status === "pending") return "in_progress";
  return "done";
}

/** Cockpit approval-queue items: pending and failed first, approved (not yet applied) next, snoozed, then finished. */
export function approvalItemStage(item: { status: string }): ActionStage {
  if (item.status === "pending" || item.status === "failed") return "needs_action";
  if (item.status === "approved") return "in_progress";
  if (item.status === "snoozed") return "other";
  return "done";
}

/** Cockpit release list: failed, blocked or ready-to-deploy first, drafts and running deploys next, finished last. */
export function cockpitReleaseStage(release: { status: string; blockerCount?: number }): ActionStage {
  if (release.status === "deployed" || release.status === "rolled_back") return "done";
  if (release.status === "failed" || release.status === "ready" || (release.blockerCount ?? 0) > 0) return "needs_action";
  if (release.status === "draft" || release.status === "deploying") return "in_progress";
  return "other";
}
