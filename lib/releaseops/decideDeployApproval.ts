import "server-only";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { approvalsOf, decide } from "@/lib/releaseops/deployApprovals";

export type DecideDeployApprovalResult =
  | { ok: true; status: string; approvals: number; requiredApprovals: number }
  | { ok: false; httpStatus: number; error: string };

/**
 * Someone other than the requester approves or rejects one deploy approval request. When the
 * environment names an approver group, only its members may decide (any role); otherwise owners
 * and admins.
 * Shared by the web cockpit and the desktop app; serialized per request and audited.
 */
export async function decideDeployApproval(input: { organizationId: string; userId: string; roles: string[]; id: string; decision: "approve" | "reject"; note?: unknown }): Promise<DecideDeployApprovalResult> {
  const { organizationId, userId, id } = input;
  const body = { decision: input.decision, note: input.note };
  try {
    type Row = NonNullable<Awaited<ReturnType<typeof prisma.deployApprovalRequest.findFirst>>>;
    type Outcome = { kind: "error"; status: number; error: string } | { kind: "ok"; row: Row; result: string; approvals: number };
    const outcome: Outcome = await prisma.$transaction(async (tx): Promise<Outcome> => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`v19:deploy_approval:${id}`}, 0))`;
      const row = await tx.deployApprovalRequest.findFirst({ where: { id, organizationId } });
      if (!row) return { kind: "error", status: 404, error: "request_not_found" };
      // An emergency bypass needs a second OWNER OR ADMIN, whatever the environment's approver group.
      const env = row.kind === "bypass" ? null : await tx.environment.findFirst({ where: { id: row.environmentId, organizationId }, select: { approverGroupId: true } });
      if (row.kind === "bypass") {
        if (!input.roles.includes("owner") && !input.roles.includes("admin")) return { kind: "error", status: 403, error: "workspace_admin_required" };
      // The rule in force now decides who may approve; a request made under another rule can't be decided.
      } else if ((env?.approverGroupId ?? null) !== (row.approverGroupId ?? null)) return { kind: "error", status: 409, error: "approver_rule_changed" };
      else if (row.approverGroupId) {
        const group = await tx.approverGroup.findFirst({ where: { id: row.approverGroupId, organizationId }, select: { memberUserIds: true } });
        if (!group?.memberUserIds.includes(userId)) return { kind: "error", status: 403, error: "not_in_approver_group" };
      } else if (!input.roles.includes("owner") && !input.roles.includes("admin")) {
        return { kind: "error", status: 403, error: "workspace_admin_required" };
      }
      const next = decide({ status: row.status, requestedBy: row.requestedBy, required: row.requiredApprovals, approvals: approvalsOf(row.approvals), expiresAt: row.expiresAt }, { userId, decision: body.decision, now: new Date() });
      if (!next.ok) return { kind: "error", status: next.error === "self_approval_forbidden" ? 403 : 409, error: next.error };
      // Each approver's note is kept with their approval, so no note overwrites another.
      const note = typeof body.note === "string" ? body.note.trim().slice(0, 2000) : "";
      const approvals = note && body.decision === "approve" ? next.approvals.map((a) => (a.userId === userId ? { ...a, note } : a)) : next.approvals;
      await tx.deployApprovalRequest.update({ where: { id }, data: { status: next.status, approvals: approvals as unknown as object, ...(note && body.decision === "reject" ? { decidedNote: note } : {}) } });
      return { kind: "ok", row, result: next.status, approvals: next.approvals.length };
    });
    if (outcome.kind === "error") return { ok: false, httpStatus: outcome.status, error: outcome.error };
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: body.decision === "approve" ? "deploy_approval.approved" : "deploy_approval.rejected", subjectKind: "environment", subjectId: outcome.row.environmentId, summary: `${body.decision === "approve" ? "Approved" : "Rejected"} deploying ${outcome.row.repositoryFullName}@${outcome.row.commitSha.slice(0, 12)} (${outcome.approvals}/${outcome.row.requiredApprovals})`, actorUserId: userId }).catch(() => undefined);
    return { ok: true, status: outcome.result, approvals: outcome.approvals, requiredApprovals: outcome.row.requiredApprovals };
  } catch {
    return { ok: false, httpStatus: 503, error: "deploy_approvals_unavailable" };
  }
}
