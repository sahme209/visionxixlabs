/**
 * GET /api/desktop/decisions   The decisions other V19 services wait on for the signed-in person, beside deploy
 *                              approvals: privileged access requests, V19 change tickets, V19 Batch flow changes and deploy releases paused at a manual step. Only items this person may decide (never their own).
 *                              Each list is null when it could not be read. Reading changes nothing; deciding stays
 *                              on each service's own page with its own rules. Desktop sessions only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { isWorkspaceAdminRole } from "@/lib/desktop/desktopAuthorization";
import { readOtherDecisions } from "@/lib/needsYou/otherDecisionsServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "release_gate:read", route: "GET /api/desktop/decisions", allowApiKey: false });
  if (!session || !session.role) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const d = await readOtherDecisions(String(session.organizationId), { userId: session.userId, isAdmin: isWorkspaceAdminRole(session.role) });
  return NextResponse.json({ ok: true, data: {
    access: d.access ?? null, changeTickets: d.changeTickets ?? null, batch: d.batch ?? null, releasePauses: d.releasePauses ?? null,
  } }, { headers: noStore });
}
