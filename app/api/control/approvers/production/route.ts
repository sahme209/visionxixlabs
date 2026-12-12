/**
 * POST { userId }: let a member who joined as an approver approve Production. Owners only. Puts
 * them in Production's approver group (made from today's owners and admins plus them when
 * Production has none) and audits it like the approver-groups and environment approvals routes.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { USER_ID_RE, letApproveProduction } from "@/lib/onboarding/productionApprovers.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.userId || !ctx.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const body = await request.json().catch(() => null) as { userId?: unknown } | null;
  if (typeof body?.userId !== "string" || !USER_ID_RE.test(body.userId)) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  const result = await letApproveProduction({ organizationId: String(ctx.organizationId), actorUserId: String(ctx.userId), isOwner: ctx.roles.includes("owner"), userId: body.userId });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status, headers: noStore });
  return NextResponse.json({ ok: true, data: { groupName: result.groupName, approvers: result.approvers, changed: result.changed } }, { headers: noStore });
}
