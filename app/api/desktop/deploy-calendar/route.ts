/** GET /api/desktop/deploy-calendar — the workspace's deploy calendar: environments, slots, last week's deploys, rules, your link. Any member. */
import { NextResponse, type NextRequest } from "next/server";
import { calendarResponse } from "@/lib/deployCalendar/calendarHttp";
import { desktopCalendarCaller } from "./_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const caller = await desktopCalendarCaller(request, "GET /api/desktop/deploy-calendar");
  if (!caller) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  return calendarResponse(caller);
}
