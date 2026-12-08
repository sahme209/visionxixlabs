/**
 * GET  /api/control/on-call   Schedules, who is on call now, escalation policies and recent pages.
 * POST /api/control/on-call   (same origin)
 *   acknowledge      { pageId }                                           anyone who was paged, owners, admins
 *   save_schedule    { id?, name, timeZone, rotationStartAt, shiftHours, participantUserIds }   owners and admins
 *   delete_schedule  { id }
 *   add_override     { scheduleId, userId, startsAt, endsAt }
 *   delete_override  { id }
 *   save_policy      { id?, name, severities, steps, repeatTimes }
 *   delete_policy    { id }
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { changeOnCall, readOnCall, type OnCallCaller, type OnCallHttpOut } from "@/lib/onCall/onCallHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: OnCallHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

async function caller(): Promise<OnCallCaller | null> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: isAdminOrOwner({ email: c.email, roles: c.roles }) };
}

export async function GET() {
  const c = await caller();
  if (!c) return send({ status: 403, body: { ok: false, error: "workspace_membership_required" } });
  return send(await readOnCall(c, { noise: true }));
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return send({ status: 403, body: { ok: false, error: "invalid_request_origin" } });
  const c = await caller();
  if (!c) return send({ status: 403, body: { ok: false, error: "workspace_membership_required" } });
  const body = await req.json().catch(() => null);
  return send(await changeOnCall(c, body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null));
}
