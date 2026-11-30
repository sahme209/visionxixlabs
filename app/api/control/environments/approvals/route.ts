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
 * PUT { environmentId, level: 0 | 1 | 2 }: how many owners or admins other than the requester
 * must approve a release to this environment. Owners and admins may add or raise a rule; only
 * owners may lower or remove one. Every change is audited.
 */
export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.userId || !ctx.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const organizationId = String(ctx.organizationId); const userId = String(ctx.userId);
  const isOwner = ctx.roles.includes("owner"); const isAdmin = isOwner || ctx.roles.includes("admin");
  if (!isAdmin) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403, headers: noStore });
  const body = await request.json().catch(() => null) as { environmentId?: unknown; level?: unknown } | null;
  if (typeof body?.environmentId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(body.environmentId) || !isApprovalLevel(body.level)) {
    return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  }
  const environmentId = body.environmentId; const level = body.level;
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const env = await tx.environment.findFirst({ where: { id: environmentId, organizationId }, select: { id: true, slug: true, approvalPolicyId: true } });
      if (!env) return { status: 404, error: "environment_not_found" } as const;
      const from = await readEnvironmentApprovalLevel(tx, organizationId, env.approvalPolicyId);
      if (!canChangeApprovals({ from, to: level, isOwner, isAdmin })) return { status: 403, error: "workspace_owner_required_to_lower" } as const;
      if (from === level) return { status: 200, from, slug: env.slug, changed: false } as const;
      await setEnvironmentApprovals(tx, { organizationId, environmentId, level, actorId: userId });
      return { status: 200, from, slug: env.slug, changed: true } as const;
    });
    if ("error" in outcome) return NextResponse.json({ ok: false, error: outcome.error }, { status: outcome.status, headers: noStore });
    if (outcome.changed) {
      await recordAudit({
        organizationId: idFactory.organization(organizationId), actorUserId: idFactory.user(userId), actorKind: "user",
        action: "environment.approvals_changed", outcome: "success", entityRef: `environment:${environmentId}`,
        correlationId: idFactory.correlation(`approvals_${Date.now().toString(36)}`), source: "live",
        detail: { environment: outcome.slug, from: outcome.from, to: level },
      }).catch(() => undefined);
    }
    const approvers = await prisma.orgMembership.count({ where: { organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin"] } } });
    return NextResponse.json({ ok: true, data: { level, approversShort: approversShort(level, approvers) } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "approvals_unavailable" }, { status: 503, headers: noStore });
  }
}
