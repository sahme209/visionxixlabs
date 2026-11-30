import "server-only";

import { prisma } from "@/lib/db";
import { readEnvironmentApprovalLevel } from "./setEnvironmentApprovals";

/**
 * Deploy approvals: how an environment's approval rule is met for a direct deploy.
 *
 * The person deploying asks for approval of one commit of one repository to one environment.
 * Owners or admins other than the requester approve it in the cockpit (Governance). Once it has
 * the environment's required number of approvals it can be used for one deployment within its
 * validity window; the deploy marks it used.
 */
export const APPROVAL_VALID_HOURS = 24;
export const COMMIT_SHA = /^[0-9a-f]{40}$/;

export interface Approval { userId: string; at: string }

export function approvalsOf(raw: unknown): Approval[] {
  return Array.isArray(raw) ? raw.filter((a): a is Approval => !!a && typeof a === "object" && typeof (a as Approval).userId === "string" && typeof (a as Approval).at === "string") : [];
}

/** Pure: apply one decision. Returns the new state or a refusal code. */
export function decide(input: { status: string; requestedBy: string; required: number; approvals: Approval[]; expiresAt: Date }, decider: { userId: string; decision: "approve" | "reject"; now: Date }):
  { ok: true; status: "pending" | "approved" | "rejected"; approvals: Approval[] } | { ok: false; error: "request_not_pending" | "request_expired" | "self_approval_forbidden" | "already_approved_by_you" } {
  if (input.status !== "pending") return { ok: false, error: "request_not_pending" };
  if (input.expiresAt <= decider.now) return { ok: false, error: "request_expired" };
  if (decider.userId === input.requestedBy) return { ok: false, error: "self_approval_forbidden" };
  if (decider.decision === "reject") return { ok: true, status: "rejected", approvals: input.approvals };
  if (input.approvals.some((a) => a.userId === decider.userId)) return { ok: false, error: "already_approved_by_you" };
  const approvals = [...input.approvals, { userId: decider.userId, at: decider.now.toISOString() }];
  return { ok: true, status: approvals.length >= input.required ? "approved" : "pending", approvals };
}

/** The approval level an environment requires right now (0 = none). */
export async function requiredApprovalsFor(organizationId: string, environmentId: string): Promise<number> {
  const env = await prisma.environment.findUnique({ where: { id: environmentId }, select: { organizationId: true, approvalPolicyId: true } });
  if (!env || env.organizationId !== organizationId) return 0;
  return readEnvironmentApprovalLevel(prisma, organizationId, env.approvalPolicyId ?? null);
}

/** An approved, unused, unexpired approval for exactly this deploy, or null. */
export async function findUsableApproval(input: { organizationId: string; environmentId: string; repositoryFullName: string; commitSha: string; now: Date }) {
  return prisma.deployApprovalRequest.findFirst({
    where: { organizationId: input.organizationId, environmentId: input.environmentId, repositoryFullName: input.repositoryFullName, commitSha: input.commitSha, status: "approved", usedAt: null, expiresAt: { gt: input.now } },
    orderBy: { createdAt: "desc" }, select: { id: true, requestedBy: true },
  });
}

/** Mark an approval used by one deployment. False if someone else used it first. */
export async function markApprovalUsed(id: string, executionId: string | null): Promise<boolean> {
  const r = await prisma.deployApprovalRequest.updateMany({ where: { id, status: "approved", usedAt: null }, data: { status: "used", usedAt: new Date(), usedByExecutionId: executionId } });
  return r.count === 1;
}
