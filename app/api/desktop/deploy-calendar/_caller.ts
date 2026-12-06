import type { NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import type { CalendarCaller } from "@/lib/deployCalendar/calendarHttp";

/** The desktop member; those with policy:manage (owners and admins) also manage the calendar. */
export async function desktopCalendarCaller(request: NextRequest, route: string): Promise<CalendarCaller | null> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route, allowApiKey: false });
  if (!session) return null;
  const manager = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route, allowApiKey: false, requiredCapability: "policy:manage", recordHeartbeat: false }).catch(() => null);
  return { organizationId: String(session.organizationId), userId: String(session.userId), canManage: Boolean(manager && manager.userId === session.userId && manager.organizationId === session.organizationId) };
}
