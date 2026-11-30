import "server-only";

import { prisma } from "@/lib/db";
import { APPROVER_ROLES, approvalPolicyName, type ApprovalLevel } from "./environmentApprovalPolicy";

type Tx = Pick<typeof prisma, "axiomApprovalPolicy" | "environment">;

/** The workspace's shared policy row for a level, created on first use. */
async function policyIdForLevel(tx: Tx, organizationId: string, level: Exclude<ApprovalLevel, 0>, actorId: string): Promise<string> {
  const name = approvalPolicyName(level);
  const existing = await tx.axiomApprovalPolicy.findFirst({
    where: { organizationId, name, enabled: true, blockAction: false, requiredApprovals: level },
    orderBy: { createdAt: "asc" }, select: { id: true },
  });
  if (existing) return existing.id;
  const created = await tx.axiomApprovalPolicy.create({
    data: {
      organizationId, name, requiredApprovals: level, requiredRoles: [...APPROVER_ROLES], enabled: true, blockAction: false, createdBy: actorId,
      description: "Owners or admins other than the requester must approve before a release deploys to environments with this rule.",
    },
    select: { id: true },
  });
  return created.id;
}

/** Current approval level of an environment's policy (0 when it has none or the policy is gone). */
export async function readEnvironmentApprovalLevel(tx: Tx, organizationId: string, approvalPolicyId: string | null): Promise<number> {
  if (!approvalPolicyId) return 0;
  const policy = await tx.axiomApprovalPolicy.findFirst({ where: { id: approvalPolicyId, organizationId }, select: { requiredApprovals: true, enabled: true } });
  return policy?.enabled ? policy.requiredApprovals : 0;
}

/** Point one environment at the policy for a level (or at none for level 0). */
export async function setEnvironmentApprovals(tx: Tx, input: { organizationId: string; environmentId: string; level: ApprovalLevel; actorId: string }): Promise<{ approvalPolicyId: string | null }> {
  const approvalPolicyId = input.level === 0 ? null : await policyIdForLevel(tx, input.organizationId, input.level, input.actorId);
  const updated = await tx.environment.updateMany({ where: { id: input.environmentId, organizationId: input.organizationId }, data: { approvalPolicyId } });
  if (updated.count !== 1) throw new Error("environment_not_found");
  return { approvalPolicyId };
}
