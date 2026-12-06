/**
 * GET  /api/control/change-calendar?from=ISO&days=7              The change calendar (windows, freezes, booked changes, deploys, conflicts).
 * GET  /api/control/change-calendar?slots=1&environmentId=&minutes=60&days=14   Free slots on one environment.
 * GET  /api/control/change-calendar?feed=1                        Whether a calendar subscription link is on.
 * POST /api/control/change-calendar  { action: "create_feed" | "revoke_feed" }   owners and admins (same origin)
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { createFeed, readCalendar, readFeedState, revokeFeed, suggestSlots, type TicketCaller, type TicketHttpOut } from "@/lib/changeTickets/v19/ticketHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: TicketHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

async function caller(): Promise<TicketCaller | null> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: isAdminOrOwner({ email: c.email, roles: c.roles }) };
}

export async function GET(req: NextRequest) {
  const c = await caller();
  if (!c) return send({ status: 403, body: { ok: false, error: "workspace_membership_required" } });
  const q = req.nextUrl.searchParams;
  if (q.get("feed") === "1") return send(await readFeedState(c));
  if (q.get("slots") === "1") return send(await suggestSlots(c, { environmentId: q.get("environmentId"), minutes: q.get("minutes"), days: q.get("days") }));
  return send(await readCalendar(c, { from: q.get("from"), days: q.get("days") }));
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return send({ status: 403, body: { ok: false, error: "invalid_request_origin" } });
  const c = await caller();
  if (!c) return send({ status: 403, body: { ok: false, error: "workspace_membership_required" } });
  const body = await req.json().catch(() => null) as { action?: unknown } | null;
  if (body?.action === "create_feed") return send(await createFeed(c, req.nextUrl.origin));
  if (body?.action === "revoke_feed") return send(await revokeFeed(c));
  return send({ status: 400, body: { ok: false, error: "invalid_payload" } });
}
