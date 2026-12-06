/** POST /api/desktop/deploy-calendar/feed/stop — stop your subscription link, or (owners and admins) anyone's { feedId? }. Audited. */
import { NextResponse, type NextRequest } from "next/server";
import { revokeFeedResponse } from "@/lib/deployCalendar/calendarHttp";
import { desktopCalendarCaller } from "../../_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<Response> {
  const caller = await desktopCalendarCaller(request, "POST /api/desktop/deploy-calendar/feed/stop");
  if (!caller) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  return revokeFeedResponse(caller, await request.json().catch(() => null));
}
