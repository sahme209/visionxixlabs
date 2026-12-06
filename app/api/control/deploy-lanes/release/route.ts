/**
 * POST /api/control/deploy-lanes/release { claimId } — leave the line yourself, or (owners and admins)
 * release anyone's place or hold. Releasing a hold raises a conflict alert. Audited.
 */
import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { laneReleaseResponse } from "@/lib/deployLanes/laneHttp";
import { laneCaller } from "../_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const caller = await laneCaller();
  if (!caller) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  return laneReleaseResponse(caller, await request.json().catch(() => null));
}
