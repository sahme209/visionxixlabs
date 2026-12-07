/**
 * GET /api/desktop/reservoir
 *
 * This UTC month's recorded AI spend per day, split by task, for the desktop app's Reservoir picture.
 * The allowance itself comes from the usage snapshot the desktop already reads. Any accepted workspace
 * member can read it. Read-only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readReservoirDays } from "@/lib/billing/reservoirRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/reservoir", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const now = new Date();
  const data = await readReservoirDays(String(session.organizationId), now).catch(() => null);
  if (!data) return NextResponse.json({ ok: false, error: "usage_unavailable" }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data: { ...data, readAt: now.toISOString() } }, { headers: noStore });
}
