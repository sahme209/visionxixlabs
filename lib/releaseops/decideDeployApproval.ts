import "server-only";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { approvalsOf, decide } from "@/lib/releaseops/deployApprovals";
import { readMembership } from "@/lib/releaseops/approverGroupStore";

export type DecideDeployApprovalResult =
  | { ok: true; status: string; approvals: number; requiredApprovals: number; kind?: string }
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
    type Outcome = { kind: "error"; status: number; error: string } | { kind: "ok"; row: Row; result: string; approvals: number; soleAdmin: boolean };
    const outcome: Outcome = await prisma.$transaction(async (tx): Promise<Outcome> => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`v19:deploy_approval:${id}`}, 0))`;
      const row = await tx.deployApprovalRequest.findFirst({ where: { id, organizationId } });
      if (!row) return { kind: "error", status: 404, error: "request_not_found" };
      const env = await tx.environment.findFirst({ where: { id: row.environmentId, organizationId }, select: { approverGroupId: true } });
      if (row.kind === "bypass") {
        // An emergency bypass needs a second person. Where the environment names an approver group (a PCI CAB,
        // a PHI change board), that person must be in the group, whatever their role; without a group, an owner or admin.
        if (env?.approverGroupId) {
          const group = await tx.approverGroup.findFirst({ where: { id: env.approverGroupId, organizationId }, select: { memberUserIds: true } });
          if (!group?.memberUserIds.includes(userId)) return { kind: "error", status: 403, error: "not_in_approver_group" };
        } else if (!input.roles.includes("owner") && !input.roles.includes("admin")) return { kind: "error", status: 403, error: "workspace_admin_required" };
      // The rule in force now decides who may approve; a request made under another rule can't be decided.
      } else if ((env?.approverGroupId ?? null) !== (row.approverGroupId ?? null)) return { kind: "error", status: 409, error: "approver_rule_changed" };
      else if (row.approverGroupId) {
        const group = await tx.approverGroup.findFirst({ where: { id: row.approverGroupId, organizationId }, select: { memberUserIds: true } });
        if (!group?.memberUserIds.includes(userId)) return { kind: "error", status: 403, error: "not_in_approver_group" };
      } else if (!input.roles.includes("owner") && !input.roles.includes("admin")) {
        return { kind: "error", status: 403, error: "workspace_admin_required" };
      }
      // Like a signature: an approval records who signed, when and why. The reason is required.
      const note = typeof body.note === "string" ? body.note.trim().slice(0, 2000) : "";
      if (body.decision === "approve" && note.length < 3) return { kind: "error", status: 400, error: "approval_reason_required" };
      const signer = await tx.user.findUnique({ where: { id: userId }, select: { email: true, name: true } });
      // Deploy approvals without an approver group, decided by the workspace's only owner or admin.
      const soleAdmin = row.kind !== "bypass" && !row.approverGroupId && row.requestedBy === userId
        && await readMembership(organizationId).then((m) => m.ownersAndAdmins.length === 1 && m.ownersAndAdmins[0] === userId);
      const next = decide({ status: row.status, requestedBy: row.requestedBy, required: row.requiredApprovals, approvals: approvalsOf(row.approvals), expiresAt: row.expiresAt }, { userId, decision: body.decision, now: new Date(), soleAdmin });
      if (!next.ok) return { kind: "error", status: next.error === "self_approval_forbidden" ? 403 : 409, error: next.error };
      // Each approver's reason and identity are kept with their approval, so none overwrites another.
      const approvals = body.decision === "approve" ? next.approvals.map((a) => (a.userId === userId ? { ...a, note, ...(signer?.email ? { email: signer.email } : {}), ...(signer?.name ? { name: signer.name } : {}) } : a)) : next.approvals;
      await tx.deployApprovalRequest.update({ where: { id }, data: { status: next.status, approvals: approvals as unknown as object, ...(note && body.decision === "reject" ? { decidedNote: note } : {}) } });
      return { kind: "ok", row, result: next.status, approvals: next.approvals.length, soleAdmin };
    });
    if (outcome.kind === "error") return { ok: false, httpStatus: outcome.status, error: outcome.error };
    const bypass = outcome.row.kind === "bypass";
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId,
      kind: bypass ? (body.decision === "approve" ? "release.production_bypass_agreed" : "release.production_bypass_refused") : body.decision === "approve" ? "deploy_approval.approved" : "deploy_approval.rejected",
      subjectKind: "environment", subjectId: outcome.row.environmentId,
      summary: bypass ? `${body.decision === "approve" ? "Agreed to" : "Refused"} an emergency bypass for ${outcome.row.repositoryFullName}@${outcome.row.commitSha.slice(0, 12)} requested by ${outcome.row.requestedBy}` : `${body.decision === "approve" ? "Approved" : "Rejected"} deploying ${outcome.row.repositoryFullName}@${outcome.row.commitSha.slice(0, 12)} (${outcome.approvals}/${outcome.row.requiredApprovals})${outcome.soleAdmin ? " as the workspace's only owner or admin" : ""}`,
      actorUserId: userId, detailJson: { requestId: outcome.row.id, kind: outcome.row.kind, soleAdmin: outcome.soleAdmin, note: typeof body.note === "string" ? body.note.trim().slice(0, 2000) : null } }).catch(() => undefined);
    return { ok: true, status: outcome.result, approvals: outcome.approvals, requiredApprovals: outcome.row.requiredApprovals, kind: outcome.row.kind };
  } catch {
    return { ok: false, httpStatus: 503, error: "deploy_approvals_unavailable" };
  }
}
