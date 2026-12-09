import { prisma } from "@/lib/db";
import { SITE_URL } from "@/lib/seo";
import { statusReadProblem } from "@/lib/status/statusReadProblem";
import { conditionalResponse } from "@/lib/status/conditionalGet";
import { maintenanceCalendar, MAINTENANCE_CALENDAR_KEEP_DAYS, type MaintenanceCalendarRow } from "@/lib/status/maintenanceCalendar";

export const dynamic = "force-dynamic";

const CALENDAR_UNREAD = "The maintenance list could not be read just now, so V19 won't send a calendar that would remove scheduled windows from your calendar. Keep your last copy and try again in a minute.";

/** iCalendar feed of scheduled maintenance: subscribe once in any calendar app. Cancelled windows are never listed. */
export async function GET(request: Request) {
  const now = new Date();
  let rows: MaintenanceCalendarRow[];
  try {
    rows = await prisma.statusMaintenance.findMany({
      where: { status: { in: ["scheduled", "in_progress", "completed"] }, scheduledUntil: { gte: new Date(now.getTime() - MAINTENANCE_CALENDAR_KEEP_DAYS * 24 * 60 * 60 * 1000) } },
      orderBy: { scheduledFor: "asc" },
      take: 100,
      select: { id: true, title: true, body: true, status: true, components: true, scheduledFor: true, scheduledUntil: true, updatedAt: true },
    });
  } catch {
    // Never send an empty calendar when the list could not be read: a subscribed calendar app
    // would delete every window it knows. A 503 makes it keep the last copy until the next refresh.
    return statusReadProblem({ instance: "/status/maintenance.ics", title: "Maintenance could not be read", detail: CALENDAR_UNREAD });
  }
  return conditionalResponse(request, maintenanceCalendar(SITE_URL, rows, now), {
    "content-type": "text/calendar; charset=utf-8",
    "content-disposition": 'inline; filename="v19-maintenance.ics"',
    "cache-control": "public, max-age=300",
    "access-control-allow-origin": "*",
  // No Last-Modified: a completed window leaves this calendar after 30 days without any newer
  // time, so If-Modified-Since could return a stale 304. The ETag alone decides here.
  }, { prefix: "ics" });
}

/** Answers the browser preflight for a cross-origin conditional read (If-None-Match). */
export { statusPreflight as OPTIONS } from "@/lib/status/statusPreflight";
