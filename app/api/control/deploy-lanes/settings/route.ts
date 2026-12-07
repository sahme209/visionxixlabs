/** POST /api/control/deploy-lanes/settings { environmentId, mode, maxHoldMinutes } — owners and admins; audited. */
import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { laneSettingsResponse } from "@/lib/deployLanes/laneHttp";
import { laneCaller } from "../_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const caller = await laneCaller();
  if (!caller) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  return laneSettingsResponse(caller, await request.json().catch(() => null));
}
