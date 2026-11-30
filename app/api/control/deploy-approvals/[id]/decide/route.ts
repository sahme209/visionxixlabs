import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { approvalsOf, decide } from "@/lib/releaseops/deployApprovals";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST { decision: "approve" | "reject", note? }: someone other than the requester decides. When the
 * request's environment names an approver group, only members of that group may decide (any role);
 * otherwise owners and admins.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  const { id } = await params;
  const body = await request.json().catch(() => null) as { decision?: unknown; note?: unknown } | null;
  if (body?.decision !== "approve" && body?.decision !== "reject") return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  const organizationId = String(c.organizationId); const userId = String(c.userId);
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`v19:deploy_approval:${id}`}, 0))`;
      const row = await tx.deployApprovalRequest.findFirst({ where: { id, organizationId } });
      if (!row) return { status: 404, error: "request_not_found" } as const;
      // An emergency bypass needs a second OWNER OR ADMIN, whatever the environment's approver group.
      const env = row.kind === "bypass" ? null : await tx.environment.findFirst({ where: { id: row.environmentId, organizationId }, select: { approverGroupId: true } });
      if (row.kind === "bypass") {
        if (!c.roles.includes("owner") && !c.roles.includes("admin")) return { status: 403, error: "workspace_admin_required" } as const;
      // The rule in force now decides who may approve; a request made under another rule can't be decided.
      } else if ((env?.approverGroupId ?? null) !== (row.approverGroupId ?? null)) return { status: 409, error: "approver_rule_changed" } as const;
      else if (row.approverGroupId) {
        const group = await tx.approverGroup.findFirst({ where: { id: row.approverGroupId, organizationId }, select: { memberUserIds: true } });
        if (!group?.memberUserIds.includes(userId)) return { status: 403, error: "not_in_approver_group" } as const;
      } else if (!c.roles.includes("owner") && !c.roles.includes("admin")) {
        return { status: 403, error: "workspace_admin_required" } as const;
      }
      const next = decide({ status: row.status, requestedBy: row.requestedBy, required: row.requiredApprovals, approvals: approvalsOf(row.approvals), expiresAt: row.expiresAt }, { userId, decision: body.decision as "approve" | "reject", now: new Date() });
      if (!next.ok) return { status: next.error === "self_approval_forbidden" ? 403 : 409, error: next.error } as const;
      // Each approver's note is kept with their approval, so no note overwrites another.
      const note = typeof body.note === "string" ? body.note.trim().slice(0, 2000) : "";
      const approvals = note && body.decision === "approve" ? next.approvals.map((a) => (a.userId === userId ? { ...a, note } : a)) : next.approvals;
      await tx.deployApprovalRequest.update({ where: { id }, data: { status: next.status, approvals: approvals as unknown as object, ...(note && body.decision === "reject" ? { decidedNote: note } : {}) } });
      return { status: 200, row, result: next.status, approvals: next.approvals.length } as const;
    });
    if ("error" in outcome) return NextResponse.json({ ok: false, error: outcome.error }, { status: outcome.status });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: body.decision === "approve" ? "deploy_approval.approved" : "deploy_approval.rejected", subjectKind: "environment", subjectId: outcome.row.environmentId, summary: `${body.decision === "approve" ? "Approved" : "Rejected"} deploying ${outcome.row.repositoryFullName}@${outcome.row.commitSha.slice(0, 12)} (${outcome.approvals}/${outcome.row.requiredApprovals})`, actorUserId: userId }).catch(() => undefined);
    return NextResponse.json({ ok: true, data: { status: outcome.result, approvals: outcome.approvals, requiredApprovals: outcome.row.requiredApprovals } });
  } catch {
    return NextResponse.json({ ok: false, error: "deploy_approvals_unavailable" }, { status: 503 });
  }
}
