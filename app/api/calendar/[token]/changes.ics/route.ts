/**
 * GET /api/calendar/<token>/changes.ics — a workspace's change calendar as an iCalendar feed, for
 * Google Calendar, Outlook or Apple Calendar to subscribe to. The secret token in the address is the
 * only credential (calendar apps can't send headers); owners and admins create and revoke it in the
 * cockpit's Change calendar. Booked changes and freezes only: titles, environments, windows, states.
 */
import { NextResponse } from "next/server";
import { feedIcs } from "@/lib/changeTickets/v19/ticketHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const body = await feedIcs(token).catch(() => undefined);
  if (body === undefined) return new NextResponse("Calendar unavailable, try again later.\n", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  if (body === null) return new NextResponse("This calendar link isn't valid any more.\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  return new NextResponse(body, { status: 200, headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "private, max-age=300", "X-Robots-Tag": "noindex" } });
}
