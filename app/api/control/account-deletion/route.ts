import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { cancelAccountDeletion, readAccountDeletion, scheduleAccountDeletion } from "@/lib/security/workspaceDeletionServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

/** GET: whether the signed-in person's own account is scheduled for deletion. Any signed-in person, about themselves only. */
export async function GET(): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.userId || !c.email) return NextResponse.json({ ok: false, error: "sign_in_required" }, { status: 401, headers: noStore });
  try {
    const view = await readAccountDeletion(String(c.userId));
    return NextResponse.json({ ok: true, data: { ...view, email: c.email } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "account_deletion_unavailable" }, { status: 503, headers: noStore });
  }
}

/** POST { action: "schedule", confirm: "<your sign-in email>" } | { action: "cancel" }. Acts on the caller's own account only. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.userId || !c.email) return NextResponse.json({ ok: false, error: "sign_in_required" }, { status: 401, headers: noStore });
  const body = (await request.json().catch(() => null)) as { action?: unknown; confirm?: unknown } | null;
  try {
    if (body?.action === "schedule") {
      if (typeof body.confirm !== "string" || body.confirm.length > 320) return NextResponse.json({ ok: false, error: "confirm_mismatch" }, { status: 400, headers: noStore });
      const r = await scheduleAccountDeletion({ userId: String(c.userId), email: c.email, confirm: body.confirm });
      return NextResponse.json(r, { status: r.ok ? 200 : 409, headers: noStore });
    }
    if (body?.action === "cancel") {
      const r = await cancelAccountDeletion({ userId: String(c.userId) });
      return NextResponse.json(r, { status: r.ok ? 200 : 409, headers: noStore });
    }
    return NextResponse.json({ ok: false, error: "invalid_action" }, { status: 400, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "account_deletion_unavailable" }, { status: 503, headers: noStore });
  }
}
