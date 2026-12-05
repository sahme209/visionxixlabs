import "server-only";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { APPROVAL_VALID_HOURS, approverGroupFor } from "@/lib/releaseops/deployApprovals";
import { emailApprovalRequest } from "@/lib/releaseops/releaseEmailNotificationsServer";

/**
 * Ask for an approval on someone's behalf: one exact commit of one repository, to deploy to (kind
 * "deploy") or merge into the branch that feeds (kind "merge") one environment. Used by the V19 Agent,
 * which asks as the person it works for; people decide in the app under Deployments → Approvals.
 * An open request for the same thing is reused rather than duplicated. Audited and emailed like a
 * request made by hand.
 */
export async function requestApprovalFor(input: {
  organizationId: string; userId: string; environmentId: string; repositoryFullName: string; commitSha: string;
  reason: string; requiredApprovals: number; kind: "deploy" | "merge";
}): Promise<{ ok: true; id: string; existing: boolean } | { ok: false; error: "deploy_approvals_unavailable" }> {
  try {
    const approverGroupId = await approverGroupFor(input.organizationId, input.environmentId);
    const existing = await prisma.deployApprovalRequest.findFirst({
      where: { organizationId: input.organizationId, environmentId: input.environmentId, repositoryFullName: input.repositoryFullName, commitSha: input.commitSha, requestedBy: input.userId, kind: input.kind, status: { in: ["pending", "approved"] }, expiresAt: { gt: new Date() } },
      select: { id: true, approverGroupId: true, requiredApprovals: true },
    });
    if (existing && (existing.approverGroupId ?? null) === approverGroupId && existing.requiredApprovals >= input.requiredApprovals) return { ok: true, id: existing.id, existing: true };
    const reason = input.reason.trim().slice(0, 2000);
    const created = await prisma.deployApprovalRequest.create({ data: {
      organizationId: input.organizationId, environmentId: input.environmentId, repositoryFullName: input.repositoryFullName, commitSha: input.commitSha,
      reason, requestedBy: input.userId, requiredApprovals: input.requiredApprovals, approverGroupId, kind: input.kind,
      expiresAt: new Date(Date.now() + APPROVAL_VALID_HOURS * 3_600_000),
    } });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId, kind: "deploy_approval.requested", subjectKind: "environment", subjectId: input.environmentId,
      summary: `V19 Agent requested approval to ${input.kind === "merge" ? "merge" : "deploy"} ${input.repositoryFullName}@${input.commitSha.slice(0, 12)}: ${reason.slice(0, 200)}`,
      actorUserId: input.userId, detailJson: { requestId: created.id, kind: input.kind, origin: "v19_agent" },
    }).catch(() => undefined);
    await emailApprovalRequest({ id: created.id, organizationId: input.organizationId, environmentId: input.environmentId, repositoryFullName: input.repositoryFullName, commitSha: input.commitSha, reason, requestedBy: input.userId, approverGroupId: approverGroupId ?? null }).catch(() => undefined);
    return { ok: true, id: created.id, existing: false };
  } catch {
    return { ok: false, error: "deploy_approvals_unavailable" };
  }
}
