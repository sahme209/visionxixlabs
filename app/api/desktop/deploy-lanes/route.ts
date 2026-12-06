/** GET /api/desktop/deploy-lanes — who's deploying right now (Deployments → Runs → Who's deploying). */
import { NextResponse, type NextRequest } from "next/server";
import { laneBoardResponse } from "@/lib/deployLanes/laneHttp";
import { desktopLaneCaller } from "./_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const caller = await desktopLaneCaller(request, "GET /api/desktop/deploy-lanes");
  if (!caller) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  return laneBoardResponse(caller);
}
