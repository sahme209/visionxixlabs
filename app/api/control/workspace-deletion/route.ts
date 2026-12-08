import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { cancelDeletion, readDeletion, scheduleDeletion } from "@/lib/security/workspaceDeletionServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
/** The membership role (last in the list); a time-limited elevation never counts here. */
const membershipRole = (roles: string[]) => roles[roles.length - 1];

/** GET: whether this workspace is scheduled for deletion. Owners and admins only. */
export async function GET(): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const role = membershipRole(c.roles);
  if (role !== "owner" && role !== "admin") return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403, headers: noStore });
  try {
    const view = await readDeletion(String(c.organizationId));
    return NextResponse.json({ ok: true, data: { ...view, canEdit: role === "owner", workspaceId: String(c.organizationId) } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "workspace_deletion_unavailable" }, { status: 503, headers: noStore });
  }
}

/** POST { action: "schedule", confirm: "<workspace ID>" } | { action: "cancel" }. Owners only. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.email) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const body = (await request.json().catch(() => null)) as { action?: unknown; confirm?: unknown } | null;
  const role = membershipRole(c.roles);
  try {
    if (body?.action === "schedule") {
      if (typeof body.confirm !== "string" || body.confirm.length > 300) return NextResponse.json({ ok: false, error: "confirm_mismatch" }, { status: 400, headers: noStore });
      const r = await scheduleDeletion({ organizationId: String(c.organizationId), role, userId: String(c.userId), email: c.email, confirm: body.confirm });
      return NextResponse.json(r, { status: r.ok ? 200 : r.error === "owner_required" ? 403 : 409, headers: noStore });
    }
    if (body?.action === "cancel") {
      const r = await cancelDeletion({ organizationId: String(c.organizationId), role, userId: String(c.userId) });
      return NextResponse.json(r, { status: r.ok ? 200 : r.error === "owner_required" ? 403 : 409, headers: noStore });
    }
    return NextResponse.json({ ok: false, error: "invalid_action" }, { status: 400, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "workspace_deletion_unavailable" }, { status: 503, headers: noStore });
  }
}
