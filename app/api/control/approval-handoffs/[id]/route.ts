/**
 * DELETE /api/control/approval-handoffs/{id}: take a hand-off back. Its maker may; owners and admins may take back anyone's.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { revokeHandoff } from "@/lib/approvalHandoff/handoffServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  const { id } = await params;
  try {
    const r = await revokeHandoff({ organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: c.roles.includes("owner") || c.roles.includes("admin") }, id);
    return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ ok: false, error: r.error }, { status: r.error === "handoff_not_found" ? 404 : r.error === "not_yours" ? 403 : 409 });
  } catch {
    return NextResponse.json({ ok: false, error: "approval_handoffs_unavailable" }, { status: 503 });
  }
}
