/** POST /api/desktop/deploy-calendar/feed — make your calendar subscription link (replaces your earlier one); shown once. Audited. */
import { NextResponse, type NextRequest } from "next/server";
import { createFeedResponse } from "@/lib/deployCalendar/calendarHttp";
import { desktopCalendarCaller } from "../_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<Response> {
  const caller = await desktopCalendarCaller(request, "POST /api/desktop/deploy-calendar/feed");
  if (!caller) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  return createFeedResponse(caller);
}
