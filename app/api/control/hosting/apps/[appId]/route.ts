/**
 * GET /api/control/hosting/apps/<appId>   One hosted app: environments (what runs, domains with DNS and HTTPS
 * status, plain variables), deployments, pull-request previews, server and per-app metrics, secret names.
 */
import { NextResponse } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { appDetail } from "@/lib/hosting/hostingApps";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(_request: Request, { params }: { params: Promise<{ appId: string }> }) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const { appId } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(appId)) return NextResponse.json({ ok: false, error: "app_not_found" }, { status: 404, headers: noStore });
  try {
    const detail = await appDetail(String(c.organizationId), appId);
    if (!detail) return NextResponse.json({ ok: false, error: "app_not_found" }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data: { ...detail, canEdit: isAdminOrOwner({ email: c.email, roles: c.roles }) } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
