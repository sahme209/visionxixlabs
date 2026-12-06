/**
 * GET /api/desktop/change-calendar — the change calendar in the desktop app (Deployments → Calendar):
 * ?from=ISO&days=7, or ?slots=1&environmentId=&minutes=&days= for free slots. The calendar
 * subscription link is managed in the cockpit. Desktop sessions only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { isWorkspaceAdminRole } from "@/lib/desktop/desktopAuthorization";
import { readCalendar, suggestSlots, type TicketHttpOut } from "@/lib/changeTickets/v19/ticketHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: TicketHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

export async function GET(request: NextRequest): Promise<NextResponse> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/change-calendar", allowApiKey: false });
  if (!p || !p.role) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  const c = { organizationId: p.organizationId, userId: p.userId, isAdmin: isWorkspaceAdminRole(p.role) };
  const q = request.nextUrl.searchParams;
  if (q.get("slots") === "1") return send(await suggestSlots(c, { environmentId: q.get("environmentId"), minutes: q.get("minutes"), days: q.get("days") }));
  return send(await readCalendar(c, { from: q.get("from"), days: q.get("days") }));
}
