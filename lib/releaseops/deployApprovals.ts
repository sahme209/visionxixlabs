import "server-only";

import { prisma } from "@/lib/db";
import { readEnvironmentApprovalLevel } from "./setEnvironmentApprovals";
import { readGroupMembers, readMembership } from "./approverGroupStore";
import { approvalsStillValid, eligibleApprovers } from "./approverGroups";
import { soloSelfApprovalStillValid } from "./soloSelfApproval";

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

export interface Approval { userId: string; at: string; note?: string; /** The requester approved their own request as the only member of the workspace. */ self?: boolean;
  /** The V19 Agent recorded this approval on behalf of `userId`, under their approval hand-off (lib/approvalHandoff). Still that one person's approval. */
  byAgent?: boolean; handoffId?: string; conditions?: string[] }

export function approvalsOf(raw: unknown): Approval[] {
  return Array.isArray(raw) ? raw.filter((a): a is Approval => !!a && typeof a === "object" && typeof (a as Approval).userId === "string" && typeof (a as Approval).at === "string") : [];
}

/** Pure: apply one decision. Returns the new state or a refusal code. */
export function decide(input: { status: string; requestedBy: string; required: number; approvals: Approval[]; expiresAt: Date }, decider: { userId: string; decision: "approve" | "reject"; now: Date; /** Checked by the caller: a one-person workspace's owner approving their own request. */ soloSelfApproval?: boolean }):
  { ok: true; status: "pending" | "approved" | "rejected"; approvals: Approval[] } | { ok: false; error: "request_not_pending" | "request_expired" | "self_approval_forbidden" | "already_approved_by_you" } {
  if (input.status !== "pending") return { ok: false, error: "request_not_pending" };
  if (input.expiresAt <= decider.now) return { ok: false, error: "request_expired" };
  const self = decider.userId === input.requestedBy;
  // Nobody decides their own request, except the owner of a one-person workspace (checked by the caller).
  if (self && !decider.soloSelfApproval) return { ok: false, error: "self_approval_forbidden" };
  if (decider.decision === "reject") return { ok: true, status: "rejected", approvals: input.approvals };
  if (input.approvals.some((a) => a.userId === decider.userId)) return { ok: false, error: "already_approved_by_you" };
  const approval: Approval = self ? { userId: decider.userId, at: decider.now.toISOString(), self: true } : { userId: decider.userId, at: decider.now.toISOString() };
  // One person can only ever count once: a self-approval meets a rule of one approval, never two.
  const approvals = [...input.approvals, approval];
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
export async function findUsableApproval(input: { organizationId: string; environmentId: string; repositoryFullName: string; commitSha: string; now: Date; deployerUserId: string; requiredApprovals: number; /** deploy (default) or merge: one kind never counts as the other. */ kind?: "deploy" | "merge" }) {
  const candidates = await prisma.deployApprovalRequest.findMany({
    where: { organizationId: input.organizationId, environmentId: input.environmentId, repositoryFullName: input.repositoryFullName, commitSha: input.commitSha, requestedBy: input.deployerUserId, kind: input.kind ?? "deploy", status: "approved", usedAt: null, expiresAt: { gt: input.now } },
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
    if (approvals.length < input.requiredApprovals) continue;
    // A one-person workspace's self-approval counts only while the workspace is still that one owner.
    if (approvals.length === 1 && approvals[0].self === true && approvals[0].userId === input.deployerUserId) {
      const members = await prisma.orgMembership.findMany({ where: { organizationId: input.organizationId, acceptedAt: { not: null } }, select: { userId: true, role: true }, take: 3 });
      if (input.requiredApprovals <= 1 && soloSelfApprovalStillValid(members, input.deployerUserId)) return { id: c.id, requestedBy: c.requestedBy, approverUserIds: [input.deployerUserId], selfApproved: true };
      continue;
    }
    if (approvals.some((a) => a.userId === input.deployerUserId)) continue;
    const eligible = eligibleApprovers({ groupMembers, ownersAndAdmins: membership.ownersAndAdmins, acceptedMembers: membership.accepted, requestedBy: c.requestedBy });
    if (!approvalsStillValid(approvals.map((a) => a.userId), eligible)) continue;
    return { id: c.id, requestedBy: c.requestedBy, approverUserIds: approvals.map((a) => a.userId) };
  }
  return null;
}

/**
 * What the requester should be told while an approval is still missing: the latest unused request for
 * this commit (pending with how many approvals, or rejected with the reason) and who decides.
 */
export async function approvalRequestStatus(input: { organizationId: string; environmentId: string; repositoryFullName: string; commitSha: string; deployerUserId: string; requiredApprovals: number; now: Date }): Promise<string> {
  const groupId = await approverGroupFor(input.organizationId, input.environmentId).catch(() => null);
  const group = groupId ? await prisma.approverGroup.findFirst({ where: { id: groupId, organizationId: input.organizationId }, select: { name: true } }).catch(() => null) : null;
  const who = group ? `members of ${group.name}` : "owners or admins other than you";
  const n = input.requiredApprovals;
  const latest = await prisma.deployApprovalRequest.findFirst({
    where: { organizationId: input.organizationId, environmentId: input.environmentId, repositoryFullName: input.repositoryFullName, commitSha: input.commitSha, requestedBy: input.deployerUserId, kind: "deploy", usedAt: null, createdAt: { gt: new Date(input.now.getTime() - APPROVAL_VALID_HOURS * 3_600_000) } },
    orderBy: { createdAt: "desc" }, select: { status: true, approvals: true, decidedNote: true, expiresAt: true },
  }).catch(() => null);
  if (latest?.status === "rejected") return `Your approval request for this commit was rejected${latest.decidedNote ? `: “${latest.decidedNote}”` : "."} Address it, then request approval again.`;
  // A one-person workspace: its owner may approve their own request (with a reason) when the rule needs one approval.
  const membership = await readMembership(input.organizationId).catch(() => null);
  if (!group && membership && membership.accepted.length === 1 && membership.accepted[0] === input.deployerUserId && n === 1) {
    if (latest?.status === "pending" && latest.expiresAt > input.now) return "Approval requested. You're the only member of this workspace, so you can approve it yourself with a reason in the desktop app under Deployments → Approvals. It's recorded as self-approved.";
    return "Needs 1 approval. You're the only member of this workspace, so request it below and approve it yourself with a reason in the desktop app. It's recorded as self-approved.";
  }
  if (latest?.status === "pending" && latest.expiresAt > input.now) {
    const have = approvalsOf(latest.approvals).length;
    return `Approval requested: ${have} of ${n} recorded. Waiting for ${who} to decide in the app under Deployments → Approvals (or in the web cockpit).`;
  }
  if (!group) {
    // A one-person workspace can't meet the rule: say so instead of offering a request nobody can approve.
    const others = membership ? membership.ownersAndAdmins.filter((u) => u !== input.deployerUserId).length : null;
    if (others !== null && others < n) return `Needs ${n} approval${n === 1 ? "" : "s"} from ${who}, and this workspace has ${others === 0 ? "no other owner or admin" : `only ${others} other owner${others === 1 ? "" : "s"} or admin${others === 1 ? "" : "s"}`}. Invite one under Members in the cockpit, or an owner can lower the rule under Governance → Environment approvals.`;
  }
  return `Needs ${n} approval${n === 1 ? "" : "s"} from ${who}. Request approval below.`;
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

/** Give back an approval claimed with no deployment (a governed change or merge) when its write did not land. */
export async function releaseUnboundApprovalClaim(id: string): Promise<void> {
  await prisma.deployApprovalRequest.updateMany({ where: { id, status: "used", usedByExecutionId: null }, data: { status: "approved", usedAt: null } });
}

/** Record which deployment used an approval that was claimed before the deployment existed (Agent deploys). */
export async function bindApprovalClaim(id: string, executionId: string): Promise<void> {
  await prisma.deployApprovalRequest.updateMany({ where: { id, status: "used", usedByExecutionId: null }, data: { usedByExecutionId: executionId } });
}

/**
 * Two-person emergency bypass. An emergency production bypass needs a second owner or admin to agree,
 * for exactly this commit, environment and requester, within the last hour. Workspaces with a single
 * owner or admin can't have a second person, so the bypass stays one person's audited decision there
 * (and is recorded as such).
 */
export async function bypassAgreement(input: { organizationId: string; environmentId: string; repositoryFullName: string; commitSha: string; deployerUserId: string; now: Date }): Promise<{ ok: true; approvalId: string | null; soleAdmin: boolean; expiresAt?: string } | { ok: false; error: "bypass_second_person_required" }> {
  const membership = await readMembership(input.organizationId);
  if (membership.ownersAndAdmins.length <= 1) return { ok: true, approvalId: null, soleAdmin: true };
  const rows = await prisma.deployApprovalRequest.findMany({
    where: { organizationId: input.organizationId, environmentId: input.environmentId, repositoryFullName: input.repositoryFullName, commitSha: input.commitSha, requestedBy: input.deployerUserId, kind: "bypass", status: "approved", usedAt: null, expiresAt: { gt: input.now } },
    orderBy: { createdAt: "desc" }, take: 5, select: { id: true, approvals: true, expiresAt: true },
  });
  for (const r of rows) {
    const approvers = approvalsOf(r.approvals).map((a) => a.userId);
    if (approvers.length && approvers.every((u) => u !== input.deployerUserId && membership.ownersAndAdmins.includes(u))) return { ok: true, approvalId: r.id, soleAdmin: false, ...(r.expiresAt ? { expiresAt: new Date(r.expiresAt).toISOString() } : {}) };
  }
  return { ok: false, error: "bypass_second_person_required" };
}
