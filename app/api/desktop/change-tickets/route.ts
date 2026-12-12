/**
 * GET/POST /api/desktop/change-tickets — V19 change tickets in the desktop app (Tickets → Change
 * requests): read, preview, raise, approve, reject, move and withdraw; ?slots=1&environmentId=&minutes=&days= for free slots. Same handlers as the cockpit
 * (lib/changeTickets/v19/ticketHttp.ts). Desktop sessions only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { isWorkspaceAdminRole } from "@/lib/desktop/desktopAuthorization";
import { createTicket, decide, manageStandard, rescheduleTicket, previewTicket, readTickets, suggestSlots, type TicketCaller, type TicketHttpOut } from "@/lib/changeTickets/v19/ticketHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: TicketHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

async function caller(request: NextRequest, route: string, write: boolean): Promise<TicketCaller | null> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: write ? "pipeline:trigger" : "pipeline:read", route, allowApiKey: false });
  if (!p || !p.role) return null;
  return { organizationId: p.organizationId, userId: p.userId, isAdmin: isWorkspaceAdminRole(p.role) };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await caller(request, "GET /api/desktop/change-tickets", false);
  if (!c) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  const q = request.nextUrl.searchParams;
  if (q.get("slots") === "1") return send(await suggestSlots(c, { environmentId: q.get("environmentId"), minutes: q.get("minutes"), days: q.get("days") }));
  return send(await readTickets(c));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const c = await caller(request, "POST /api/desktop/change-tickets", true);
  if (!c) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return send({ status: 400, body: { ok: false, error: "invalid_payload" } });
  return send(body.action === "create" ? await createTicket(c, body) : body.action === "preview" ? await previewTicket(c, body) : body.action === "reschedule" ? await rescheduleTicket(c, body) : typeof body.action === "string" && body.action.startsWith("standard_") ? await manageStandard(c, body) : await decide(c, body));
}
