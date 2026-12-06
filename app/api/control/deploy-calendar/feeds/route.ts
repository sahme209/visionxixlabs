/** GET /api/control/deploy-calendar/feeds — owners and admins: every working calendar subscription link (who, made, last read). */
import { NextResponse } from "next/server";
import { feedListResponse } from "@/lib/deployCalendar/calendarHttp";
import { controlCalendarCaller } from "../_caller";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(): Promise<NextResponse> {
  const caller = await controlCalendarCaller();
  if (!caller) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  return feedListResponse(caller);
}
