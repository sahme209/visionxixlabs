/**
 * Environment approval rules: how many owners or admins (other than the person who requested a
 * release) must approve before it can deploy to an environment.
 *
 * Each level is one shared AxiomApprovalPolicy row per workspace, named by its level, so
 * environments that need the same thing point at the same row. Pure helpers here; the database
 * writes are in setEnvironmentApprovals.
 */
/** Up to five distinct approvers (a change advisory board can need several). */
export const APPROVAL_LEVELS = [0, 1, 2, 3, 4, 5] as const;
export type ApprovalLevel = (typeof APPROVAL_LEVELS)[number];

export const APPROVER_ROLES = ["owner", "admin"] as const;

export const approvalPolicyName = (level: Exclude<ApprovalLevel, 0>) =>
  `Environment approval: ${level} ${level === 1 ? "reviewer" : "reviewers"}`;

export function isApprovalLevel(value: unknown): value is ApprovalLevel {
  return typeof value === "number" && (APPROVAL_LEVELS as readonly number[]).includes(value);
}

/**
 * Lowering or removing an approval rule makes deployments easier, so only owners may do it.
 * Owners and admins may add or raise one.
 */
export function canChangeApprovals(input: { from: number; to: ApprovalLevel; isOwner: boolean; isAdmin: boolean }): boolean {
  if (!input.isOwner && !input.isAdmin) return false;
  return input.to >= input.from || input.isOwner;
}

/**
 * Requesters can't approve their own release, so a level needs that many approvers besides the
 * requester. Returns how many more owners or admins the workspace needs (0 when it has enough).
 */
export function approversShort(level: ApprovalLevel, ownersAndAdmins: number): number {
  if (level === 0) return 0;
  // A sole owner or admin can approve their own deploys (recorded as a sole-admin decision).
  if (ownersAndAdmins === 1) return 0;
  return Math.max(0, level + 1 - ownersAndAdmins);
}
