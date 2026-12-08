/** POST /api/desktop/deploy-lanes/settings { environmentId, mode, maxHoldMinutes } — policy:manage; audited. */
import { NextResponse, type NextRequest } from "next/server";
import { laneSettingsResponse } from "@/lib/deployLanes/laneHttp";
import { desktopLaneCaller } from "../_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<Response> {
  const caller = await desktopLaneCaller(request, "POST /api/desktop/deploy-lanes/settings");
  if (!caller) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  return laneSettingsResponse(caller, await request.json().catch(() => null));
}
