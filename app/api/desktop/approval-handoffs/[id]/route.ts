/**
 * DELETE /api/desktop/approval-handoffs/{id}: take a hand-off back. The person who made it may; owners and admins may take back anyone's.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { revokeHandoff } from "@/lib/approvalHandoff/handoffServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "DELETE /api/desktop/approval-handoffs/{id}", allowApiKey: false });
  if (!session || session.credentialKind !== "desktop_session") return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const { id } = await params;
  try {
    const r = await revokeHandoff({ organizationId: String(session.organizationId), userId: String(session.userId), isAdmin: session.role === "owner" || session.role === "admin" }, id);
    return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ ok: false, error: r.error }, { status: r.error === "handoff_not_found" ? 404 : r.error === "not_yours" ? 403 : 409 });
  } catch {
    return NextResponse.json({ ok: false, error: "approval_handoffs_unavailable" }, { status: 503 });
  }
}
