/** POST /api/desktop/deploy-calendar/slots — book a deploy slot { environmentId, title, startsAt, endsAt, repositoryFullName?, ref?, note? }. Audited. */
import { NextResponse, type NextRequest } from "next/server";
import { bookSlotResponse } from "@/lib/deployCalendar/calendarHttp";
import { desktopCalendarCaller } from "../_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<Response> {
  const caller = await desktopCalendarCaller(request, "POST /api/desktop/deploy-calendar/slots");
  if (!caller) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  return bookSlotResponse(caller, await request.json().catch(() => null));
}
