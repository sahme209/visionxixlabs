/**
 * Two people to make an admin (owners/admins). Session auth; the workspace comes from the session.
 *   GET  — waiting requests and the last decided ones.
 *   POST — { id, action: approve|reject|withdraw, note? }. Never the asker or the person being promoted.
 * Rules in lib/iam/adminPromotion.ts, IO in adminPromotionServer.ts.
 */
import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { currentContext } from "@/lib/auth/currentContext";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { decidePromotion, listPromotions } from "@/lib/iam/adminPromotionServer";

export const dynamic = "force-dynamic";
const noStore = { headers: { "Cache-Control": "no-store" } } as const;

async function admin(): Promise<{ organizationId: string; userId: string } | NextResponse> {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.sessionUserId) return NextResponse.json({ ok: false, error: "sign_in_required" }, { status: 401, ...noStore });
  const organizationId = String(ctx.organizationId);
  if (!await authorizedForOrganization(String(ctx.sessionUserId), organizationId, true)) return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403, ...noStore });
  return { organizationId, userId: String(ctx.sessionUserId) };
}

export async function GET() {
  const who = await admin();
  if (who instanceof NextResponse) return who;
  try { return NextResponse.json({ ok: true, ...(await listPromotions(who.organizationId)) }, noStore); }
  catch { return NextResponse.json({ ok: false, error: "admin_promotions_unavailable" }, { status: 503, ...noStore }); }
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const who = await admin();
  if (who instanceof NextResponse) return who;
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const action = body?.action;
  if (typeof body?.id !== "string" || (action !== "approve" && action !== "reject" && action !== "withdraw")) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, ...noStore });
  const note = typeof body.note === "string" ? body.note.trim() : "";
  try {
    const out = await decidePromotion({ org: who.organizationId, id: body.id, deciderId: who.userId, action, note });
    if (out.ok) return NextResponse.json(out, noStore);
    const status = out.error === "not_found" ? 404 : out.error === "note_too_long" ? 400 : out.error === "own_request" || out.error === "own_promotion" || out.error === "not_owner_or_admin" || out.error === "not_allowed" ? 403 : 409;
    return NextResponse.json(out, { status, ...noStore });
  } catch { return NextResponse.json({ ok: false, error: "admin_promotions_unavailable" }, { status: 503, ...noStore }); }
}
