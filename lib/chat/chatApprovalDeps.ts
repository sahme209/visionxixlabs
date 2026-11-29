/** Database-backed dependencies for approve-from-chat. The rules live in chatApprovalService.ts. */
import "server-only";
import { prisma } from "@/lib/db";
import { decideApproval, getApproval } from "@/lib/approvals/approvalEngine";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory } from "@/lib/domain/ids";
import { persistApprovalVote, withBoundApprovalWrite } from "@/lib/workforce/persistApprovalVote";
import { resumePipelineStageFromApproval, type ApprovalTerminalStatus } from "@/lib/workforce/pipelines/resumeFromApproval";
import { advancePipelineRun } from "@/lib/workforce/pipelines/pipelineRunner";
import type { ChatActor, ChatApprovalDeps, ChatProvider } from "./chatApprovalService";

const linkWhere = (a: ChatActor) => ({ provider_externalTenantId_externalUserId: { provider: a.provider, externalTenantId: a.externalTenantId, externalUserId: a.externalUserId } });

async function audit(organizationId: string, userId: string, action: "chat.identity_linked" | "chat.identity_unlinked" | "engineer.approval_voted" | "approval.grant" | "approval.deny", entityRef: string, correlationId: string, detail: Record<string, unknown>) {
  try {
    await recordAudit({ organizationId: idFactory.organization(organizationId), actorUserId: idFactory.user(userId), actorKind: "user", action, outcome: "success", entityRef, correlationId: idFactory.correlation(correlationId), source: "live", detail });
  } catch { /* best-effort */ }
}

export const chatApprovalDeps: ChatApprovalDeps = {
  now: () => new Date(),

  async connectedTenant(organizationId: string, provider: ChatProvider) {
    if (provider === "teams") {
      const b = await prisma.chatTenantBinding.findUnique({ where: { organizationId_provider: { organizationId, provider } }, select: { externalTenantId: true } });
      return b?.externalTenantId ?? null;
    }
    const c = await prisma.tenantIntegrationConnection.findUnique({ where: { organizationId_provider: { organizationId, provider } }, select: { status: true, revokedAt: true, externalAccountId: true } });
    return c && c.status === "active" && !c.revokedAt && c.externalAccountId ? c.externalAccountId : null;
  },

  async bindTenant(organizationId, provider, externalTenantId, userId) {
    // Slack is bound by its connection, never by a link.
    if (provider !== "teams") return "";
    try {
      await prisma.chatTenantBinding.create({ data: { organizationId, provider, externalTenantId, boundByUserId: userId } });
    } catch { /* another request bound it first; read the winner below */ }
    const b = await prisma.chatTenantBinding.findUnique({ where: { organizationId_provider: { organizationId, provider } }, select: { externalTenantId: true } });
    return b?.externalTenantId ?? "";
  },

  async memberRole(organizationId, userId) {
    const m = await prisma.orgMembership.findFirst({ where: { organizationId, userId, acceptedAt: { not: null } }, select: { role: true } });
    return m ? String(m.role) : null;
  },

  async findLink(actor) {
    return prisma.chatIdentityLink.findUnique({ where: linkWhere(actor), select: { organizationId: true, userId: true, revokedAt: true } });
  },

  async saveLink(actor, organizationId, userId) {
    const existing = await prisma.chatIdentityLink.findUnique({ where: linkWhere(actor), select: { id: true, organizationId: true, userId: true, revokedAt: true } });
    if (existing && !existing.revokedAt && (existing.userId !== userId || existing.organizationId !== organizationId)) return "owned_by_other";
    if (existing) await prisma.chatIdentityLink.update({ where: { id: existing.id }, data: { organizationId, userId, revokedAt: null } });
    else await prisma.chatIdentityLink.create({ data: { organizationId, userId, provider: actor.provider, externalTenantId: actor.externalTenantId, externalUserId: actor.externalUserId } });
    await audit(organizationId, userId, "chat.identity_linked", `chat:${actor.provider}`, `chat_link_${Date.now().toString(36)}`, { provider: actor.provider, externalTenantId: actor.externalTenantId, externalUserId: actor.externalUserId });
    return "saved";
  },

  async revokeLink(actor) {
    const existing = await prisma.chatIdentityLink.findUnique({ where: linkWhere(actor), select: { id: true, organizationId: true, userId: true, revokedAt: true } });
    if (!existing || existing.revokedAt) return false;
    await prisma.chatIdentityLink.update({ where: { id: existing.id }, data: { revokedAt: new Date() } });
    await audit(existing.organizationId, existing.userId, "chat.identity_unlinked", `chat:${actor.provider}`, `chat_unlink_${Date.now().toString(36)}`, { provider: actor.provider, externalUserId: actor.externalUserId });
    return true;
  },

  async storeCode(row) {
    // A new code replaces any unused earlier code for the same person and chat.
    await prisma.$transaction([
      prisma.chatLinkCode.deleteMany({ where: { organizationId: row.organizationId, userId: row.userId, provider: row.provider, consumedAt: null } }),
      prisma.chatLinkCode.create({ data: row }),
    ]);
  },

  async consumeCode(codeHash, at) {
    const row = await prisma.chatLinkCode.findUnique({ where: { codeHash } });
    if (!row || row.consumedAt) return null;
    const won = await prisma.chatLinkCode.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: at } });
    return won.count === 1 ? row : null;
  },

  async snapshot(approvalRequestId) {
    return prisma.engineerApprovalSnapshot.findUnique({ where: { approvalRequestId }, select: { organizationId: true, action: true, status: true, requiredApprovers: true } });
  },

  async vote({ approvalRequestId, organizationId, userId, decision, via }) {
    const engineRow = getApproval(approvalRequestId);
    const persisted = await persistApprovalVote({ approvalRequestId, organizationId, principal: { kind: "user", id: userId }, rawDecision: decision, reason: `Decided in ${via === "slack" ? "Slack" : "Microsoft Teams"}`, engineSourceId: engineRow?.sourceId ?? null });
    if (persisted.kind === "reject") return { kind: "reject", reason: persisted.reason };
    const { snapshot: snap, quorum } = persisted;
    let stageTransitioned = false;
    if (quorum.isTerminal) {
      if (engineRow) {
        try { decideApproval({ approvalId: approvalRequestId, decision: quorum.status === "approved" ? "approved" : "rejected", approverUserId: userId, approverRole: "approver", reason: `Decided in ${via}` }); } catch { /* best-effort */ }
      }
      if (snap.sourceKind === "pipeline_stage" && snap.pipelineStageRunId) {
        const stageRunId = snap.pipelineStageRunId;
        try {
          const plan = resumePipelineStageFromApproval(quorum.status as ApprovalTerminalStatus);
          if (plan.stageStatus !== "no_change") {
            const u = await withBoundApprovalWrite((tx) => tx.pipelineStageRun.updateMany({ where: { id: stageRunId, status: "awaiting_approval" }, data: { status: plan.stageStatus, completedAt: new Date(), errorMessage: plan.errorMessage ?? null } }));
            stageTransitioned = u.count > 0;
            if (plan.shouldAdvanceRun && stageTransitioned) {
              const row = await prisma.pipelineStageRun.findUnique({ where: { id: stageRunId }, select: { runId: true } });
              if (row) await advancePipelineRun(row.runId);
            }
          }
        } catch { /* best-effort: the snapshot is terminal and the run can be advanced from V19 */ }
      }
    }
    const detail = { approvalId: approvalRequestId, vote: decision, approvedCount: quorum.approvedCount, rejectedCount: quorum.rejectedCount, requiredApprovers: snap.requiredApprovers, snapshotStatus: quorum.status, stageTransitioned, via };
    await audit(organizationId, userId, "engineer.approval_voted", `approval:${approvalRequestId}`, snap.correlationId, detail);
    if (quorum.isTerminal) await audit(organizationId, userId, quorum.status === "approved" ? "approval.grant" : "approval.deny", `approval:${approvalRequestId}`, snap.correlationId, detail);
    return { kind: "accepted", status: quorum.status, approvedCount: quorum.approvedCount, rejectedCount: quorum.rejectedCount, requiredApprovers: snap.requiredApprovers, isTerminal: quorum.isTerminal };
  },
};
