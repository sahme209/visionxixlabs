/**
 * PATCH /api/v1/deploy-slots/{id} — change a slot the key's owner has, in place, or end it early.
 *   { "end": "now" } ends an open slot: the deploy is done and the time left goes back to the team.
 *   Any of { title, repository, ref, note, startsAt, endsAt | minutes } changes it; a new time is checked
 *   like a booking (change window, freeze, the overlap rule). A slot that has started keeps its start.
 *
 * DELETE /api/v1/deploy-slots/{id} — cancel a slot the key's owner booked, before it ends. The slot
 * stays on the record as cancelled. A key never cancels someone else's slot, whatever its owner's role.
 *
 * Auth: Bearer API key with `deploy:slots` (or `deploy:*`).
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { resolveApiKeyDeployActor } from "@/lib/desktop/apiKeyDeployAuthority";
import { cancelSlot, changeSlot, freeSlot } from "@/lib/deployCalendar/calendarStore";
import { prisma } from "@/lib/db";
import { apiSlot, bookingWarnings, parseApiSlotChange } from "@/lib/deployCalendar/slotApi";
import { CALENDAR_ERRORS } from "@/lib/deployCalendar/calendarKernel";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ ok: false, error, ...(CALENDAR_ERRORS[error] ? { message: CALENDAR_ERRORS[error] } : {}), ...extra }, { status, headers: noStore });

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:slots", "PATCH /api/v1/deploy-slots/{id}");
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!ID.test(id)) return fail(404, "slot_not_found");
  const body = await readJson(req, 4 * 1024);
  if (body instanceof NextResponse) return body;
  const parsed = parseApiSlotChange(body.value);
  if (!parsed.ok) return fail(422, parsed.error, { detail: parsed.detail });
  const actor = await resolveApiKeyDeployActor(auth.organizationId, auth.apiKeyId);
  if (!actor.ok) return fail(actor.status, actor.error);
  const who = { organizationId: auth.organizationId, userId: actor.actor.userId, canManage: false, slotId: id, via: { apiKeyId: auth.apiKeyId } };
  const now = new Date();
  const r = parsed.value.kind === "end" ? await freeSlot({ ...who, now }) : await changeSlot({ ...who, now, body: parsed.value.body });
  if (!r.ok) return fail(r.status, r.error);
  const env = await prisma.environment.findFirst({ where: { id: r.slot.environmentId, organizationId: auth.organizationId }, select: { slug: true } }).catch(() => null);
  const slot = apiSlot(r.slot, env?.slug ?? "", actor.actor.userId, now);
  if ("freedMs" in r) return NextResponse.json({ ok: true, data: { slot, ended: true, freedMinutes: Math.round(r.freedMs / 60_000) } }, { headers: noStore });
  return NextResponse.json({ ok: true, data: { slot, changed: r.changed, verdict: r.check?.verdict ?? null, warnings: r.check ? bookingWarnings(r.check) : [] } }, { headers: noStore });
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:slots", "DELETE /api/v1/deploy-slots/{id}");
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!ID.test(id)) return fail(404, "slot_not_found");
  const actor = await resolveApiKeyDeployActor(auth.organizationId, auth.apiKeyId);
  if (!actor.ok) return fail(actor.status, actor.error);
  const r = await cancelSlot({ organizationId: auth.organizationId, userId: actor.actor.userId, canManage: false, slotId: id, via: { apiKeyId: auth.apiKeyId } });
  if (!r.ok) return fail(r.status, r.error);
  return NextResponse.json({ ok: true, data: { id, cancelled: true } }, { headers: noStore });
}
