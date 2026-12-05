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

/**
 * Tickets (deployment incidents and change tickets), using the statuses the ticket directory records.
 *
 * - Needs action: an open or mitigated incident assigned to the current user, or an open incident that is
 *   high or critical severity or has nobody assigned (`owner.state === "unassigned"`).
 * - In progress: every other open or mitigated incident, and change tickets that are pending, in progress
 *   or approved (not yet implemented).
 * - Done: resolved and won't-fix incidents; implemented, rejected and cancelled change tickets.
 * - Other: anything recorded as unknown.
 */
export function ticketStage(record:
  | { kind: "incident"; status: string; severity: string; owner?: { state: string; userId?: string } }
  | { kind: "change"; status: string },
  currentUserId?: string): ActionStage {
  if (record.kind === "change") {
    if (record.status === "pending" || record.status === "in_progress" || record.status === "approved") return "in_progress";
    if (record.status === "implemented" || record.status === "rejected" || record.status === "cancelled") return "done";
    return "other";
  }
  if (record.status === "resolved" || record.status === "wont_fix") return "done";
  if (record.status !== "open" && record.status !== "mitigated") return "other";
  const owner = record.owner;
  if (currentUserId && owner?.state === "assigned" && owner.userId === currentUserId) return "needs_action";
  if (record.status === "open" && (record.severity === "high" || record.severity === "critical" || owner?.state === "unassigned")) return "needs_action";
  return "in_progress";
}

/** What the action-first pull request stage reads. Every field except `state` is optional: callers pass what they know. */
export interface PullRequestStageInput {
  state: "open" | "closed" | "merged";
  draft?: boolean;
  authorLogin?: string | null;
  /** Set when the caller knows the viewer wrote it by other means (for example a matching commit email). */
  mine?: boolean;
  /** Logins (users) whose review is still requested. */
  requestedReviewers?: readonly string[];
  /** Latest review outcome on the current head, when known. */
  reviewDecision?: "approved" | "changes_requested" | "review_required" | null;
  /** Combined commit checks on the head, when known. */
  checks?: "failing" | "pending" | "passing" | null;
}

/**
 * Pull requests: needs action when the viewer's review is requested, or on the viewer's own pull request when
 * changes were requested or checks are failing; every other open pull request (drafts, and the viewer's own
 * waiting on others) is in progress; merged and closed are done. Logins compare case-insensitively.
 */
export function pullRequestStage(pr: PullRequestStageInput, currentUserLogin?: string): ActionStage {
  if (pr.state === "merged" || pr.state === "closed") return "done";
  if (pr.state !== "open") return "other";
  const me = currentUserLogin?.trim().toLowerCase();
  const mine = pr.mine === true || Boolean(me && pr.authorLogin?.toLowerCase() === me);
  if (me && !mine && pr.requestedReviewers?.some(login => login.toLowerCase() === me)) return "needs_action";
  if (mine && (pr.reviewDecision === "changes_requested" || pr.checks === "failing")) return "needs_action";
  return "in_progress";
}

/** Combined state of a head commit's statuses for `pullRequestStage`: any failure or error fails; unknown when none were read. */
export function combinedChecks(statuses: ReadonlyArray<{ state: string }> | null | undefined): PullRequestStageInput["checks"] {
  if (!statuses || statuses.length === 0) return null;
  if (statuses.some(status => status.state === "failure" || status.state === "error")) return "failing";
  return statuses.every(status => status.state === "success") ? "passing" : "pending";
}
