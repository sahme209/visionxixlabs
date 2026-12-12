/**
 * GET  /api/control/change-tickets   V19 change tickets (V19-<n>) with their progress and closure.
 * GET  /api/control/change-tickets?slots=1&environmentId=&minutes=60&days=14   Free slots on one environment.
 * GET  /api/control/change-tickets?export=csv&from=&to=   Tickets raised in that range as CSV (owners and admins, 400 days at most).
 * POST /api/control/change-tickets   (same origin)
 *   create   { title, environmentId, windowStart, windowEnd, summary?, repositoryFullName?, commitSha?, rollbackPlan?, testPlan? }   any member
 *   preview  { same fields as create, title optional }   any member; the risk it would get, nothing saved
 *   approve  { id, note? }   the environment's approvers, never the requester
 *   reject   { id, note }    the environment's approvers, with a reason
 *   cancel   { id, note? }   the requester, owners and admins
 *   reschedule { id, windowStart, windowEnd, preview? }   the requester, owners and admins, until a deploy is made under it
 *   review   { id, note }    an emergency's after-the-fact review: its environment's approvers, never the requester
 *   standard_propose { name, environmentId, maxMinutes, description?, repositoryFullName?, rollbackPlan? }   owners and admins
 *   standard_approve { id }  a second owner or admin, never the proposer
 *   standard_retire  { id }  owners and admins
 * create also takes changeType normal | standard (with standardChangeId) | emergency (with emergencyReason).
 * Shared with the desktop app through lib/changeTickets/v19/ticketHttp.ts.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { createHash } from "node:crypto";
import { createTicket, exportTickets, decide, manageStandard, rescheduleTicket, previewTicket, readTickets, suggestSlots, type TicketCaller, type TicketHttpOut } from "@/lib/changeTickets/v19/ticketHttp";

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
  if (q.get("slots") === "1") return send(await suggestSlots(c, { environmentId: q.get("environmentId"), minutes: q.get("minutes"), days: q.get("days") }));
  if (q.get("export") === "csv") {
    const out = await exportTickets(c, { from: q.get("from"), to: q.get("to") });
    if (!out.ok) return send({ status: out.status, body: { ok: false, error: out.error } });
    return new NextResponse(out.csv, { headers: { ...noStore, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="v19-change-tickets.csv"`, "X-Content-SHA256": createHash("sha256").update(out.csv).digest("hex") } });
  }
  return send(await readTickets(c));
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return send({ status: 403, body: { ok: false, error: "invalid_request_origin" } });
  const c = await caller();
  if (!c) return send({ status: 403, body: { ok: false, error: "workspace_membership_required" } });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return send({ status: 400, body: { ok: false, error: "invalid_payload" } });
  return send(body.action === "create" ? await createTicket(c, body) : body.action === "preview" ? await previewTicket(c, body) : body.action === "reschedule" ? await rescheduleTicket(c, body) : typeof body.action === "string" && body.action.startsWith("standard_") ? await manageStandard(c, body) : await decide(c, body));
}
