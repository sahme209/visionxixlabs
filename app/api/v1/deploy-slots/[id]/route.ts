/**
 * DELETE /api/v1/deploy-slots/{id} — cancel a slot the key's owner booked, before it ends. The slot
 * stays on the record as cancelled. A key never cancels someone else's slot, whatever its owner's role.
 *
 * Auth: Bearer API key with `deploy:slots` (or `deploy:*`).
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { resolveApiKeyDeployActor } from "@/lib/desktop/apiKeyDeployAuthority";
import { cancelSlot } from "@/lib/deployCalendar/calendarStore";
import { CALENDAR_ERRORS } from "@/lib/deployCalendar/calendarKernel";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const fail = (status: number, error: string) =>
  NextResponse.json({ ok: false, error, ...(CALENDAR_ERRORS[error] ? { message: CALENDAR_ERRORS[error] } : {}) }, { status, headers: noStore });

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
