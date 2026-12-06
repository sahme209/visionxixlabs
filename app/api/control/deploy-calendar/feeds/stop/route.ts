/** POST /api/control/deploy-calendar/feeds/stop — stop a subscription link { feedId? }: your own, or (owners and admins) anyone's. Audited. */
import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { revokeFeedResponse } from "@/lib/deployCalendar/calendarHttp";
import { controlCalendarCaller } from "../../_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const caller = await controlCalendarCaller();
  if (!caller) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  return revokeFeedResponse(caller, await request.json().catch(() => null));
}
