/** POST /api/desktop/deploy-lanes/release { claimId } — leave the line, or (policy:manage) release anyone. Audited. */
import { NextResponse, type NextRequest } from "next/server";
import { laneReleaseResponse } from "@/lib/deployLanes/laneHttp";
import { desktopLaneCaller } from "../_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<Response> {
  const caller = await desktopLaneCaller(request, "POST /api/desktop/deploy-lanes/release");
  if (!caller) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  return laneReleaseResponse(caller, await request.json().catch(() => null));
}
