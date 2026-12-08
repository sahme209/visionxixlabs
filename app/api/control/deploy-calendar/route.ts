/** GET /api/control/deploy-calendar — the workspace's deploy calendar for the cockpit. */
import { NextResponse } from "next/server";
import { calendarResponse } from "@/lib/deployCalendar/calendarHttp";
import { controlCalendarCaller } from "./_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(): Promise<NextResponse> {
  const caller = await controlCalendarCaller();
  if (!caller) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  return calendarResponse(caller);
}
