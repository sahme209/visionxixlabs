/** GET /api/desktop/deploy-lanes/timeline?environment=…&days=7 — who did what, when, on one environment. */
import { NextResponse, type NextRequest } from "next/server";
import { laneTimelineResponse } from "@/lib/deployLanes/laneHttp";
import { desktopLaneCaller } from "../_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const caller = await desktopLaneCaller(request, "GET /api/desktop/deploy-lanes/timeline");
  if (!caller) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  return laneTimelineResponse(caller, request.nextUrl.searchParams);
}
