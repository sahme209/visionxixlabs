/** POST /api/desktop/deploy-calendar/slots/change — change a booked slot in place { slotId, title?, repositoryFullName?, ref?, note?, startsAt?, endsAt? }: the person who has it, or owners and admins. Audited. */
import { NextResponse, type NextRequest } from "next/server";
import { changeSlotResponse } from "@/lib/deployCalendar/calendarHttp";
import { desktopCalendarCaller } from "../../_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<Response> {
  const caller = await desktopCalendarCaller(request, "POST /api/desktop/deploy-calendar/slots/change");
  if (!caller) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  return changeSlotResponse(caller, await request.json().catch(() => null));
}
