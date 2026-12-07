import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { refundNeverOpenedAuditorRoom } from "@/lib/compliance/auditorRoomStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

/**
 * POST: the "never opened" promise. Refunds the full price of a room the auditor never opened and
 * closes it. Owners and admins only; refused once the auditor has opened it.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401, headers: noStore });
  if (!isAdminOrOwner({ email: c.email, roles: c.roles })) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403, headers: noStore });
  const { id } = await params;
  try {
    const r = await refundNeverOpenedAuditorRoom(String(c.organizationId), id, String(c.userId));
    if (!r.ok) return NextResponse.json(r, { status: r.error === "room_not_found" ? 404 : r.error === "payment_unavailable" ? 503 : 409, headers: noStore });
    return NextResponse.json(r, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "rooms_unavailable" }, { status: 503, headers: noStore });
  }
}
