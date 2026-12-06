import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { publicUrl } from "@/lib/http/publicUrl";
import { workspaceSignOut } from "@/lib/auth/workspaceSignOutServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
/** The membership role (last in the list); a time-limited elevation never signs people out. */
const membershipRole = (roles: string[]) => roles[roles.length - 1];

/**
 * POST signs a member out of this workspace everywhere: every browser session that began before now is
 * ended at its next request, and their paired desktop sessions are revoked at once. Owners can sign
 * everyone else out in one step. Form posts from Members come back to that page; JSON gets JSON.
 * Body: { userId } or { everyone: true }.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const isForm = (request.headers.get("content-type") ?? "").startsWith("application/x-www-form-urlencoded");
  const back = (q: string) => NextResponse.redirect(publicUrl(`/control/members?${q}`, request), 303);
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  let userId: unknown; let everyone = false;
  if (isForm) {
    const f = await request.formData().catch(() => null);
    userId = f?.get("userId"); everyone = f?.get("everyone") === "1";
  } else {
    const body = await request.json().catch(() => null) as { userId?: unknown; everyone?: unknown } | null;
    userId = body?.userId; everyone = body?.everyone === true;
  }
  if (!everyone && (typeof userId !== "string" || !userId || userId.length > 200)) {
    return isForm ? back("error=invalid_member") : NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400, headers: noStore });
  }
  try {
    const r = await workspaceSignOut.signOut(String(c.organizationId), { userId: String(c.userId), role: membershipRole(c.roles) }, everyone ? "everyone" : { userId: userId as string });
    if (isForm) return back(r.ok ? `notice=${everyone ? "signed_out_all" : "signed_out"}` : `error=${r.error}`);
    return r.ok ? NextResponse.json({ ok: true, data: { desktopSessionsEnded: r.desktopSessionsEnded } }, { headers: noStore })
      : NextResponse.json({ ok: false, error: r.error }, { status: r.status, headers: noStore });
  } catch {
    return isForm ? back("error=sign_out_unavailable") : NextResponse.json({ ok: false, error: "sign_out_unavailable" }, { status: 503, headers: noStore });
  }
}
