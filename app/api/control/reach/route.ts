/**
 * GET /api/control/reach?approval=<id> | ?gateway=<id> [&glance=1] | ?records=<id>,<id>  (lib/reach/reachRoute.ts)
 *
 * The cockpit's Reach picture on an approval (Governance → Approvals, Agent gateway): what the change touches
 * in its environment and what happened the last times it shipped there (lib/reach), with the reach already
 * recorded on its decisions. Any member of the workspace. Read-only; names, versions and commits only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { answerReach } from "@/lib/reach/reachRoute";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const answer = await answerReach(String(c.organizationId), request.nextUrl.searchParams);
  return NextResponse.json(answer.body, { status: answer.status, headers: noStore });
}
