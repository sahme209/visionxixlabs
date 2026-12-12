/** POST /api/control/deploy-calendar/slots/hand-over — hand a slot to a teammate { slotId, toUserId }: the person who has it, or owners and admins. Audited. */
import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { handOverSlotResponse } from "@/lib/deployCalendar/calendarHttp";
import { controlCalendarCaller } from "../../_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const caller = await controlCalendarCaller();
  if (!caller) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  return handOverSlotResponse(caller, await request.json().catch(() => null));
}
