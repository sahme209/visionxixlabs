/**
 * GET /api/desktop/reach?approval=<id> | ?gateway=<id> [&glance=1] | ?records=<id>,<id>  (lib/reach/reachRoute.ts)
 *
 * What the desktop app's Reach picture draws on an approval (Deployments → Approvals): what the change
 * touches in its environment and what happened the last times it shipped there, from V19's own records,
 * with the digest the approval records when someone decides (lib/reach). Any accepted workspace member can
 * read it, like the approvals list; it carries names, versions and commits, never a secret value. Read-only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { answerReach } from "@/lib/reach/reachRoute";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/reach", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const answer = await answerReach(String(session.organizationId), request.nextUrl.searchParams);
  return NextResponse.json(answer.body, { status: answer.status, headers: noStore });
}
