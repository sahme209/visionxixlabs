/**
 * GET /api/desktop/recovery
 *
 * What the desktop app's Recovery picture draws (Tickets → Recovery): every deployment incident that is
 * still open or was reported in the last 30 days, with its owner, updates and times. Any accepted
 * workspace member can read it, like the ticket list. Read-only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readRecovery } from "@/lib/releaseops/recoveryRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/recovery", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const data = await readRecovery(String(session.organizationId)).catch(() => null);
  if (!data) return NextResponse.json({ ok: false, error: "recovery_unavailable" }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data }, { headers: noStore });
}
