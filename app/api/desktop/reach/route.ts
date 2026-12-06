/**
 * GET /api/desktop/reach?approval=<id> | ?gateway=<id>
 *
 * What the desktop app's Reach picture draws on an approval (Deployments → Approvals): what the change
 * touches in its environment and what happened the last times it shipped there, from V19's own records,
 * with the digest the approval records when someone decides (lib/reach). Any accepted workspace member can
 * read it, like the approvals list; it carries names, versions and commits, never a secret value. Read-only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readReach } from "@/lib/reach/reachRead";
import { listReachRecords } from "@/lib/reach/reachStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/reach", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const approval = request.nextUrl.searchParams.get("approval"); const gateway = request.nextUrl.searchParams.get("gateway");
  const ref = approval && ID.test(approval) ? { kind: "approval" as const, id: approval } : gateway && ID.test(gateway) ? { kind: "gateway" as const, id: gateway } : null;
  if (!ref) return NextResponse.json({ ok: false, error: "invalid_subject" }, { status: 400, headers: noStore });
  const organizationId = String(session.organizationId);
  try {
    const data = await readReach(organizationId, ref);
    if (!data) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404, headers: noStore });
    const records = await listReachRecords(organizationId, [ref.id]);
    return NextResponse.json({ ok: true, data: { reach: data, records } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "reach_unavailable" }, { status: 503, headers: noStore });
  }
}
