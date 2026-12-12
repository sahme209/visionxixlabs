/**
 * GET/POST /api/desktop/on-call — V19 On-call in the desktop app: who is on call, pages sent to you
 * acknowledging them, sending one on now or handing it to someone else, covering a shift ("I'll cover") and handing it back. Same reader as the cockpit (lib/onCall/onCallHttp.ts). Schedules and
 * escalation are set up in the cockpit's On-call page. Desktop sessions only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { isWorkspaceAdminRole } from "@/lib/desktop/desktopAuthorization";
import { acknowledgeOnCallPage, coverOnCallShift, escalateOnCallPage, readOnCall, reassignOnCallPage, releaseOnCallCover, type OnCallCaller, type OnCallHttpOut } from "@/lib/onCall/onCallHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: OnCallHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

async function caller(request: NextRequest, route: string): Promise<OnCallCaller | null> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route, allowApiKey: false });
  if (!p || !p.role) return null;
  return { organizationId: p.organizationId, userId: p.userId, isAdmin: isWorkspaceAdminRole(p.role) };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await caller(request, "GET /api/desktop/on-call");
  if (!c) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  return send(await readOnCall(c, { pageLimit: 20 }));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const c = await caller(request, "POST /api/desktop/on-call");
  if (!c) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (body?.action === "acknowledge") return send(await acknowledgeOnCallPage(c, body, "desktop"));
  if (body?.action === "escalate_now") return send(await escalateOnCallPage(c, body, "desktop"));
  if (body?.action === "reassign") return send(await reassignOnCallPage(c, body, "desktop"));
  if (body?.action === "cover") return send(await coverOnCallShift(c, body));
  if (body?.action === "release_cover") return send(await releaseOnCallCover(c, body));
  return send({ status: 400, body: { ok: false, error: "invalid_payload" } });
}
