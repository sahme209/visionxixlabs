/**
 * GET /api/desktop/open-water
 *
 * What the desktop app's Open water picture draws: the workspace's environments with their change window
 * rules, and the deploys that went out or were refused at a release gate in the days around now. Any
 * accepted workspace member can read it. Read-only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readOpenWater } from "@/lib/releaseops/openWaterRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/open-water", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const data = await readOpenWater(String(session.organizationId)).catch(() => null);
  if (!data) return NextResponse.json({ ok: false, error: "open_water_unavailable" }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data }, { headers: noStore });
}
