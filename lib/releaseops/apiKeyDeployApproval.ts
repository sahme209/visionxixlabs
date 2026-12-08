import "server-only";
/**
 * When an API key's governed deploy needs approval for exactly this commit, ask for it in the key owner's name:
 * reuse that owner's open request for the commit, or open one (audited, approvers emailed). Best-effort: null when
 * it can't. Used by POST /api/v1/deployments (CI) and POST /api/v1/hosting/apps/{app}/releases (`vxl host promote`
 * and `vxl host redeploy`). The owner can never approve it: approvals never include the requester.
 */
import { prisma } from "@/lib/db";
import { emailApprovalRequest } from "@/lib/releaseops/releaseEmailNotificationsServer";
import { APPROVAL_VALID_HOURS, approverGroupFor } from "@/lib/releaseops/deployApprovals";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";

export interface ApiKeyApprovalAsk {
  organizationId: string;
  environmentId: string;
  repositoryFullName: string;
  commitSha: string;
  requiredApprovals: number;
  userId: string;
  apiKeyId: string;
  ref: string;
  /** Where the request came from, e.g. "from CI" or "from the terminal (vxl host promote)". */
  via?: string;
}

export async function requestApiKeyDeployApproval(i: ApiKeyApprovalAsk): Promise<string | null> {
  const via = i.via ?? "from CI";
  try {
    const subject = { organizationId: i.organizationId, environmentId: i.environmentId, repositoryFullName: i.repositoryFullName, commitSha: i.commitSha, requestedBy: i.userId, kind: "deploy" };
    const existing = await prisma.deployApprovalRequest.findFirst({ where: { ...subject, status: "pending", expiresAt: { gt: new Date() } }, select: { id: true } });
    if (existing) return existing.id;
    const approverGroupId = await approverGroupFor(i.organizationId, i.environmentId);
    const reason = `Deployment of ${i.repositoryFullName}@${i.ref} requested ${via} with API key ${i.apiKeyId}`;
    const created = await prisma.deployApprovalRequest.create({ data: { organizationId: i.organizationId, environmentId: i.environmentId, repositoryFullName: i.repositoryFullName, commitSha: i.commitSha, reason, requestedBy: i.userId, requiredApprovals: i.requiredApprovals, approverGroupId, expiresAt: new Date(Date.now() + APPROVAL_VALID_HOURS * 3_600_000) }, select: { id: true } });
    try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: i.organizationId, kind: "deploy_approval.requested", subjectKind: "environment", subjectId: i.environmentId, summary: `Requested approval to deploy ${i.repositoryFullName}@${i.commitSha.slice(0, 12)} ${via} (API key ${i.apiKeyId})`, actorUserId: i.userId }); } catch { /* best-effort */ }
    await emailApprovalRequest({ id: created.id, organizationId: i.organizationId, environmentId: i.environmentId, repositoryFullName: i.repositoryFullName, commitSha: i.commitSha, reason, requestedBy: i.userId, approverGroupId: approverGroupId ?? null }).catch(() => undefined);
    return created.id;
  } catch {
    return null;
  }
}
