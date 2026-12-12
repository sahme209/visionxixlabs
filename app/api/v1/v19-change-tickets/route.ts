/**
 * V19 change tickets for pipelines. A CI job raises its own change ticket, waits until it is approved
 * and its window is open, then deploys with POST /api/v1/deployments and `changeTicket: "V19-n"`.
 * The key acts as its owner (the same person its deploys run as), so the owner can't approve their own
 * ticket and an approver can't deploy under one they approved. Every rule the apps apply holds:
 * validation, risk from facts, approvers, freezes, change windows, emergency and standard changes.
 *
 * GET    /api/v1/v19-change-tickets?key=V19-12            One ticket and its `standing` (mayDeployNow, waitingFor, reason).
 * GET    /api/v1/v19-change-tickets?environment=production The key owner's open tickets there.
 * POST   /api/v1/v19-change-tickets
 *   { environment, title, startsAt?: "now" | "next" | ISO time, minutes? (default 60) | endsAt?, summary?, repository?, commit?,
 *     rollbackPlan?, testPlan?, changeType?: "normal" | "standard" | "emergency", standardChange?, emergencyReason? }
 *   "next" takes the first free slot in the next 14 days. The same title again while the owner's ticket
 *   there is still open returns it (`reused`), so a retried step never raises two.
 * DELETE /api/v1/v19-change-tickets?key=V19-12             Withdraw the owner's own ticket before it closes.
 *
 * Auth: Bearer API key with `change:tickets` (or `change:*`). The owner must still be a member who can deploy.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { resolveApiKeyDeployActor } from "@/lib/desktop/apiKeyDeployAuthority";
import { parseApiTicketRequest } from "@/lib/changeTickets/v19/ticketApi";
import { parseTicketKey, TICKET_ERROR_TEXT } from "@/lib/changeTickets/v19/ticketKernel";
import { apiListTickets, apiRaiseTicket, apiReadTicket, apiWithdrawTicket, type TicketCaller, type TicketHttpOut } from "@/lib/changeTickets/v19/ticketHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const EXTRA_TEXT: Record<string, string> = {
  no_free_slot: "No free slot of that length in the next 14 days on this environment.",
};
const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => {
  const message = TICKET_ERROR_TEXT[error] ?? EXTRA_TEXT[error];
  return NextResponse.json({ ok: false, error, ...(message ? { message } : {}), ...extra }, { status, headers: noStore });
};
function send(o: TicketHttpOut): NextResponse {
  if (o.body.ok === false) return fail(o.status, String(o.body.error));
  return NextResponse.json(o.body, { status: o.status, headers: noStore });
}

async function caller(req: NextRequest, method: string): Promise<TicketCaller | NextResponse> {
  const auth = await changeApiAuth(req, "change:tickets", `${method} /api/v1/v19-change-tickets`);
  if (auth instanceof NextResponse) return auth;
  const actor = await resolveApiKeyDeployActor(auth.organizationId, auth.apiKeyId);
  if (!actor.ok) return fail(actor.status, actor.error);
  const key = await prisma.apiKey.findFirst({ where: { id: auth.apiKeyId, organizationId: auth.organizationId }, select: { name: true } }).catch(() => null);
  return { organizationId: auth.organizationId, userId: actor.actor.userId, isAdmin: false, via: `API key "${(key?.name ?? "unnamed").slice(0, 60)}"` };
}

function keyParam(req: NextRequest): number | null | "missing" {
  const raw = req.nextUrl.searchParams.get("key");
  return raw === null ? "missing" : parseTicketKey(raw.trim());
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const c = await caller(req, "GET");
  if (c instanceof NextResponse) return c;
  const key = keyParam(req);
  if (key !== "missing") return key === null ? fail(422, "invalid_query", { detail: "key is a V19 change ticket key, such as V19-12." }) : send(await apiReadTicket(c, key));
  const slug = req.nextUrl.searchParams.get("environment") ?? "";
  if (!SLUG.test(slug)) return fail(422, "invalid_query", { detail: "Send key=V19-12 for one ticket, or environment=<slug> for your open tickets there." });
  return send(await apiListTickets(c, slug));
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const c = await caller(req, "POST");
  if (c instanceof NextResponse) return c;
  const body = await readJson(req, 16 * 1024);
  if (body instanceof NextResponse) return body;
  const parsed = parseApiTicketRequest(body.value, new Date());
  if (!parsed.ok) return fail(422, parsed.error, { detail: parsed.detail });
  return send(await apiRaiseTicket(c, parsed.value));
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const c = await caller(req, "DELETE");
  if (c instanceof NextResponse) return c;
  const key = keyParam(req);
  if (key === "missing" || key === null) return fail(422, "invalid_query", { detail: "key is a V19 change ticket key, such as V19-12." });
  const note = req.nextUrl.searchParams.get("note");
  return send(await apiWithdrawTicket(c, key, note ? note.slice(0, 1000) : null));
}
