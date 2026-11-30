import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory } from "@/lib/domain/ids";
import { prisma } from "@/lib/db";
import { approversShort, canChangeApprovals, isApprovalLevel } from "@/lib/releaseops/environmentApprovalPolicy";
import { readEnvironmentApprovalLevel, setEnvironmentApprovals } from "@/lib/releaseops/setEnvironmentApprovals";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

/**
 * PUT { environmentId, level: 0..5, approverGroup?: slug | null }: how many people other than the
 * requester must approve a release to this environment, and optionally which approver group they
 * must belong to (otherwise owners and admins). Owners and admins may add or raise a rule; only
 * owners may lower or remove one, or change who may approve. Every change is audited.
 */
export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.userId || !ctx.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const organizationId = String(ctx.organizationId); const userId = String(ctx.userId);
  const isOwner = ctx.roles.includes("owner"); const isAdmin = isOwner || ctx.roles.includes("admin");
  if (!isAdmin) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403, headers: noStore });
  const body = await request.json().catch(() => null) as { environmentId?: unknown; level?: unknown; approverGroup?: unknown } | null;
  if (typeof body?.environmentId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(body.environmentId) || !isApprovalLevel(body.level)
    || (body.approverGroup !== undefined && body.approverGroup !== null && (typeof body.approverGroup !== "string" || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(body.approverGroup)))) {
    return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  }
  const environmentId = body.environmentId; const level = body.level;
  const groupSlug = body.approverGroup as string | null | undefined;
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const env = await tx.environment.findFirst({ where: { id: environmentId, organizationId }, select: { id: true, slug: true, approvalPolicyId: true, approverGroupId: true } });
      if (!env) return { status: 404, error: "environment_not_found" } as const;
      const from = await readEnvironmentApprovalLevel(tx, organizationId, env.approvalPolicyId);
      if (!canChangeApprovals({ from, to: level, isOwner, isAdmin })) return { status: 403, error: "workspace_owner_required_to_lower" } as const;
      // Who may approve: undefined keeps it; a slug names a group; null means owners and admins.
      let groupId = env.approverGroupId ?? null;
      if (groupSlug !== undefined) {
        const group = groupSlug === null ? null : await tx.approverGroup.findFirst({ where: { organizationId, slug: groupSlug }, select: { id: true } });
        if (groupSlug !== null && !group) return { status: 404, error: "group_not_found" } as const;
        groupId = group?.id ?? null;
      }
      const groupChanged = groupId !== (env.approverGroupId ?? null);
      if (groupChanged && !isOwner) return { status: 403, error: "workspace_owner_required_to_change_approvers" } as const;
      if (from === level && !groupChanged) return { status: 200, from, slug: env.slug, changed: false, groupId } as const;
      if (from !== level) await setEnvironmentApprovals(tx, { organizationId, environmentId, level, actorId: userId });
      if (groupChanged) await tx.environment.updateMany({ where: { id: environmentId, organizationId }, data: { approverGroupId: groupId } });
      return { status: 200, from, slug: env.slug, changed: true, groupId, fromGroup: env.approverGroupId ?? null } as const;
    });
    if ("error" in outcome) return NextResponse.json({ ok: false, error: outcome.error }, { status: outcome.status, headers: noStore });
    if (outcome.changed) {
      await recordAudit({
        organizationId: idFactory.organization(organizationId), actorUserId: idFactory.user(userId), actorKind: "user",
        action: "environment.approvals_changed", outcome: "success", entityRef: `environment:${environmentId}`,
        correlationId: idFactory.correlation(`approvals_${Date.now().toString(36)}`), source: "live",
        detail: { environment: outcome.slug, from: outcome.from, to: level, approverGroupFrom: "fromGroup" in outcome ? outcome.fromGroup : null, approverGroupTo: outcome.groupId },
      }).catch(() => undefined);
    }
    const group = outcome.groupId ? await prisma.approverGroup.findFirst({ where: { id: outcome.groupId, organizationId }, select: { memberUserIds: true } }) : null;
    const approvers = group ? group.memberUserIds.length : await prisma.orgMembership.count({ where: { organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin"] } } });
    return NextResponse.json({ ok: true, data: { level, approversShort: approversShort(level, approvers) } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "approvals_unavailable" }, { status: 503, headers: noStore });
  }
}
