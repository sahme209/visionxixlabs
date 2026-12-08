/**
 * GET /api/control/deploy-lanes — who's deploying right now: every environment's holder, its line,
 * V19 deploys running and conflicts in the last 24 hours. Any workspace member.
 */
import { NextResponse } from "next/server";
import { laneBoardResponse } from "@/lib/deployLanes/laneHttp";
import { laneCaller } from "./_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(): Promise<NextResponse> {
  const caller = await laneCaller();
  if (!caller) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  return laneBoardResponse(caller);
}
