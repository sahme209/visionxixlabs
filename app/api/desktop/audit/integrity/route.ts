/**
 * /api/desktop/audit/integrity: the tamper-evident audit log from the desktop app.
 *
 * GET   re-verify the workspace's seal chain (any accepted member). Read-only.
 * POST  seal the events recorded since the last seal (owners and admins). Only adds a seal.
 *
 * Same service as the cockpit's Trust tools; the workspace always comes from the desktop session.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { sealOrganizationAudit, verifyOrganizationAudit } from "@/lib/audit/sealService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/audit/integrity", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  try {
    const result = await verifyOrganizationAudit(String(session.organizationId));
    return NextResponse.json({ ok: true, data: { ...result, canSeal: session.role === "owner" || session.role === "admin" } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "audit_integrity_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/audit/integrity", allowApiKey: false, requireWorkspaceAdmin: true });
  if (!session) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403, headers: noStore });
  try {
    const result = await sealOrganizationAudit(String(session.organizationId));
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 409, headers: noStore });
    return NextResponse.json({ ok: true, data: { sealed: result.sealed ? { sequence: result.sealed.sequence, eventCount: result.sealed.eventCount, sealHash: result.sealed.sealHash, toCreatedAt: result.sealed.toCreatedAt } : null } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "audit_integrity_unavailable" }, { status: 503, headers: noStore });
  }
}
