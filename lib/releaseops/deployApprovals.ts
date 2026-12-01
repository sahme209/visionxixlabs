import "server-only";

import { prisma } from "@/lib/db";
import { readEnvironmentApprovalLevel } from "./setEnvironmentApprovals";
import { readGroupMembers, readMembership } from "./approverGroupStore";
import { approvalsStillValid, eligibleApprovers } from "./approverGroups";

/**
 * Deploy approvals: how an environment's approval rule is met for a direct deploy.
 *
 * The person deploying asks for approval of one commit of one repository to one environment.
 * Owners or admins other than the requester approve it in the cockpit (Governance). Once it has
 * the environment's required number of approvals it can be used for one deployment within its
 * validity window; the deploy marks it used.
 */
export const APPROVAL_VALID_HOURS = 24;
/** An emergency bypass agreement is short-lived: it is for the incident at hand. */
export const BYPASS_VALID_MINUTES = 60;
export const COMMIT_SHA = /^[0-9a-f]{40}$/;

/** soleAdmin: the workspace's only owner or admin approved their own request (there was no second person). */
export interface Approval { userId: string; at: string; note?: string; soleAdmin?: boolean }

export function approvalsOf(raw: unknown): Approval[] {
  return Array.isArray(raw) ? raw.filter((a): a is Approval => !!a && typeof a === "object" && typeof (a as Approval).userId === "string" && typeof (a as Approval).at === "string") : [];
}

/** Pure: apply one decision. Returns the new state or a refusal code. */
export function decide(input: { status: string; requestedBy: string; required: number; approvals: Approval[]; expiresAt: Date }, decider: { userId: string; decision: "approve" | "reject"; now: Date; soleAdmin?: boolean }):
  { ok: true; status: "pending" | "approved" | "rejected"; approvals: Approval[] } | { ok: false; error: "request_not_pending" | "request_expired" | "self_approval_forbidden" | "already_approved_by_you" } {
  if (input.status !== "pending") return { ok: false, error: "request_not_pending" };
  if (input.expiresAt <= decider.now) return { ok: false, error: "request_expired" };
  if (decider.userId === input.requestedBy && !decider.soleAdmin) return { ok: false, error: "self_approval_forbidden" };
  if (decider.decision === "reject") return { ok: true, status: "rejected", approvals: input.approvals };
  // A workspace with a single owner or admin has no second person: that person's own approval is
  // their recorded, audited decision and meets the rule on its own.
  if (decider.userId === input.requestedBy) return { ok: true, status: "approved", approvals: [{ userId: decider.userId, at: decider.now.toISOString(), soleAdmin: true }] };
  if (input.approvals.some((a) => a.userId === decider.userId)) return { ok: false, error: "already_approved_by_you" };
  const approvals = [...input.approvals, { userId: decider.userId, at: decider.now.toISOString() }];
  return { ok: true, status: approvals.length >= input.required ? "approved" : "pending", approvals };
}

/** Who may approve deploys to an environment right now: its approver group, or null for owners and admins. */
export async function approverGroupFor(organizationId: string, environmentId: string): Promise<string | null> {
  const env = await prisma.environment.findUnique({ where: { id: environmentId }, select: { organizationId: true, approverGroupId: true } });
  if (!env || env.organizationId !== organizationId) return null;
  return env.approverGroupId ?? null;
}

/** The approval level an environment requires right now (0 = none). */
export async function requiredApprovalsFor(organizationId: string, environmentId: string): Promise<number> {
  const env = await prisma.environment.findUnique({ where: { id: environmentId }, select: { organizationId: true, approvalPolicyId: true } });
  if (!env || env.organizationId !== organizationId) return 0;
  return readEnvironmentApprovalLevel(prisma, organizationId, env.approvalPolicyId ?? null);
}

/**
 * An approved, unused, unexpired approval for exactly this deploy, or null. It must be the deployer's
 * own request (an approval is for the person who asked), meet the environment's CURRENT rule (raising
 * the rule invalidates weaker approvals), and none of its approvers may be the person deploying.
 */
export async function findUsableApproval(input: { organizationId: string; environmentId: string; repositoryFullName: string; commitSha: string; now: Date; deployerUserId: string; requiredApprovals: number }) {
  const candidates = await prisma.deployApprovalRequest.findMany({
    where: { organizationId: input.organizationId, environmentId: input.environmentId, repositoryFullName: input.repositoryFullName, commitSha: input.commitSha, requestedBy: input.deployerUserId, kind: "deploy", status: "approved", usedAt: null, expiresAt: { gt: input.now } },
    orderBy: { createdAt: "desc" }, take: 20, select: { id: true, requestedBy: true, approvals: true, approverGroupId: true },
  });
  if (!candidates.length) return null;
  // Approvals count only from people who may approve NOW: the environment's current approver group
  // (or owners and admins), still accepted members of the workspace. Changing who approves voids
  // approvals given under the old rule.
  const groupId = await approverGroupFor(input.organizationId, input.environmentId);
  const membership = await readMembership(input.organizationId);
  const groupMembers = await readGroupMembers(input.organizationId, groupId);
  for (const c of candidates) {
    if ((c.approverGroupId ?? null) !== groupId) continue;
    const approvals = approvalsOf(c.approvals);
    // The only owner or admin's own decision counts while they are still the only one; a second
    // owner or admin joining voids it, and an approver group always needs its own members.
    if (!groupId && approvals.length > 0 && approvals.every((a) => a.soleAdmin === true && a.userId === input.deployerUserId)) {
      if (membership.ownersAndAdmins.length === 1 && membership.ownersAndAdmins[0] === input.deployerUserId) return { id: c.id, requestedBy: c.requestedBy };
      continue;
    }
    if (approvals.length < input.requiredApprovals) continue;
    if (approvals.some((a) => a.userId === input.deployerUserId)) continue;
    const eligible = eligibleApprovers({ groupMembers, ownersAndAdmins: membership.ownersAndAdmins, acceptedMembers: membership.accepted, requestedBy: c.requestedBy });
    if (!approvalsStillValid(approvals.map((a) => a.userId), eligible)) continue;
    return { id: c.id, requestedBy: c.requestedBy };
  }
  return null;
}

/** Claim an approval for one deployment before dispatch. False if someone else used it first. */
export async function markApprovalUsed(id: string, executionId: string | null): Promise<boolean> {
  const r = await prisma.deployApprovalRequest.updateMany({ where: { id, status: "approved", usedAt: null }, data: { status: "used", usedAt: new Date(), usedByExecutionId: executionId } });
  return r.count === 1;
}

/** Give a claimed approval back when the provider definitely rejected the dispatch. */
export async function releaseApprovalClaim(id: string, executionId: string): Promise<void> {
  await prisma.deployApprovalRequest.updateMany({ where: { id, status: "used", usedByExecutionId: executionId }, data: { status: "approved", usedAt: null, usedByExecutionId: null } });
}

/**
 * Two-person emergency bypass. An emergency production bypass needs a second owner or admin to agree,
 * for exactly this commit, environment and requester, within the last hour. Workspaces with a single
 * owner or admin can't have a second person, so the bypass stays one person's audited decision there
 * (and is recorded as such).
 */
export async function bypassAgreement(input: { organizationId: string; environmentId: string; repositoryFullName: string; commitSha: string; deployerUserId: string; now: Date }): Promise<{ ok: true; approvalId: string | null; soleAdmin: boolean } | { ok: false; error: "bypass_second_person_required" }> {
  const membership = await readMembership(input.organizationId);
  if (membership.ownersAndAdmins.length <= 1) return { ok: true, approvalId: null, soleAdmin: true };
  const rows = await prisma.deployApprovalRequest.findMany({
    where: { organizationId: input.organizationId, environmentId: input.environmentId, repositoryFullName: input.repositoryFullName, commitSha: input.commitSha, requestedBy: input.deployerUserId, kind: "bypass", status: "approved", usedAt: null, expiresAt: { gt: input.now } },
    orderBy: { createdAt: "desc" }, take: 5, select: { id: true, approvals: true },
  });
  for (const r of rows) {
    const approvers = approvalsOf(r.approvals).map((a) => a.userId);
    if (approvers.length && approvers.every((u) => u !== input.deployerUserId && membership.ownersAndAdmins.includes(u))) return { ok: true, approvalId: r.id, soleAdmin: false };
  }
  return { ok: false, error: "bypass_second_person_required" };
}
