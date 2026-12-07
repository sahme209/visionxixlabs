import { currentContext } from "@/lib/auth/currentContext";
import type { CalendarCaller } from "@/lib/deployCalendar/calendarHttp";

/** The signed-in cockpit member; owners and admins manage the calendar rules (membership role). */
export async function controlCalendarCaller(): Promise<CalendarCaller | null> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), canManage: c.roles.includes("owner") || c.roles.includes("admin") };
}
