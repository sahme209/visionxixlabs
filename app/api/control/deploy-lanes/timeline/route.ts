/** GET /api/control/deploy-lanes/timeline?environment=…&days=7 — who did what, when, on one environment. */
import { NextResponse, type NextRequest } from "next/server";
import { laneTimelineResponse } from "@/lib/deployLanes/laneHttp";
import { laneCaller } from "../_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const caller = await laneCaller();
  if (!caller) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  return laneTimelineResponse(caller, request.nextUrl.searchParams);
}
