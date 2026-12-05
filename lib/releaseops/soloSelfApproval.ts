/**
 * Self-approval for one-person workspaces (decided by the owner, 2026-12-05).
 *
 * V19's rule is that nobody approves their own change. A solo developer has nobody else, so in a
 * workspace whose only accepted member is its owner, that owner may approve their own deploy or
 * merge request, with safeguards:
 *
 *   - the workspace has exactly one accepted member, and it is the person deciding, as owner;
 *   - nobody else joined, left or changed role in the last 24 hours (a quiet period, so the exception
 *     can't be manufactured by removing the other approver just before a risky change);
 *   - the decision is made from a sign-in issued in the last 12 hours (a fresh sign-in check);
 *   - a written reason is required, as for any approval, and the approval is recorded and audited
 *     as self-approved.
 *
 * Emergency bypass agreements are not covered: they keep their own rules. The moment a second person
 * joins, the normal two-person rule applies again, and earlier self-approvals stop counting.
 */

export const SOLO_QUIET_PERIOD_MS = 24 * 60 * 60 * 1000;
export const SOLO_FRESH_SIGN_IN_MS = 12 * 60 * 60 * 1000;

export type SoloSelfApprovalRefusal =
  | "self_approval_forbidden"
  | "self_approval_team_recently_changed"
  | "self_approval_fresh_sign_in_required"
  | "self_approval_owner_required";

export interface SoloWorkspaceFacts {
  /** Accepted members of the workspace with their roles. */
  members: ReadonlyArray<{ userId: string; role: string }>;
  /** Other people's memberships created or changed (join, role change) within the quiet period. The
   * decider's own membership is left out, so a brand-new solo workspace can ship on its first day;
   * a removal of anyone else is counted separately from the audit trail. */
  membershipChangesInQuietPeriod: number;
  /** Members removed within the quiet period. */
  removalsInQuietPeriod: number;
}

/** Pure: may this person approve their own request in this workspace right now? */
export function soloSelfApprovalDecision(
  facts: SoloWorkspaceFacts,
  decider: { userId: string; signedInAt: Date | null; now: Date },
): { ok: true } | { ok: false; error: SoloSelfApprovalRefusal } {
  if (facts.members.length !== 1 || facts.members[0].userId !== decider.userId) return { ok: false, error: "self_approval_forbidden" };
  if (facts.members[0].role !== "owner") return { ok: false, error: "self_approval_owner_required" };
  if (facts.membershipChangesInQuietPeriod !== 0 || facts.removalsInQuietPeriod !== 0) return { ok: false, error: "self_approval_team_recently_changed" };
  if (!decider.signedInAt || !Number.isFinite(decider.signedInAt.getTime())) return { ok: false, error: "self_approval_fresh_sign_in_required" };
  const age = decider.now.getTime() - decider.signedInAt.getTime();
  if (age < -60_000 || age > SOLO_FRESH_SIGN_IN_MS) return { ok: false, error: "self_approval_fresh_sign_in_required" };
  return { ok: true };
}

/** Pure: does an earlier self-approval still count? Only while the workspace is still that one person. */
export function soloSelfApprovalStillValid(members: ReadonlyArray<{ userId: string; role: string }>, approverUserId: string): boolean {
  return members.length === 1 && members[0].userId === approverUserId && members[0].role === "owner";
}

export const SOLO_SELF_APPROVAL_REFUSAL_TEXT: Record<SoloSelfApprovalRefusal, string> = {
  self_approval_forbidden: "You can't approve your own request while someone else in the workspace can. Ask another approver.",
  self_approval_team_recently_changed: "Your team changed in the last 24 hours, so you can't approve your own request yet. Ask another approver, or try again later.",
  self_approval_fresh_sign_in_required: "To approve your own request, sign in again in the V19 desktop app first (sign-ins older than 12 hours don't count).",
  self_approval_owner_required: "Only the workspace owner can approve their own request in a one-person workspace.",
};

/** Minimal storage shape the IO reader needs (a Prisma client or transaction). */
export interface SoloWorkspaceRepo {
  orgMembership: {
    findMany(args: { where: { organizationId: string; acceptedAt: { not: null } }; select: { userId: true; role: true }; take: number }): Promise<Array<{ userId: string; role: string }>>;
    count(args: { where: { organizationId: string; updatedAt: { gte: Date }; NOT: { userId: string } } }): Promise<number>;
  };
  secureAuditRecord: {
    count(args: { where: { organizationId: string; action: string; occurredAt: { gte: Date } } }): Promise<number>;
  };
}

/** Read the facts the decision needs. Throws when storage is unavailable; callers fail closed. */
export async function readSoloWorkspaceFacts(repo: SoloWorkspaceRepo, organizationId: string, deciderUserId: string, now: Date): Promise<SoloWorkspaceFacts> {
  const since = new Date(now.getTime() - SOLO_QUIET_PERIOD_MS);
  const [members, membershipChangesInQuietPeriod, removalsInQuietPeriod] = await Promise.all([
    repo.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null } }, select: { userId: true, role: true }, take: 3 }),
    repo.orgMembership.count({ where: { organizationId, updatedAt: { gte: since }, NOT: { userId: deciderUserId } } }),
    repo.secureAuditRecord.count({ where: { organizationId, action: "members.remove", occurredAt: { gte: since } } }),
  ]);
  return { members, membershipChangesInQuietPeriod, removalsInQuietPeriod };
}
