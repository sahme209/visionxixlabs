/**
 * GET/POST /api/desktop/changes — production changes in the desktop app (Tickets → Production changes),
 * with the same rules as the cockpit's Changes page (lib/changes/changesHttp.ts). Desktop sessions only.
 * Any member reads; only owners and admins record a review of an unexplained change.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { isWorkspaceAdminRole } from "@/lib/desktop/desktopAuthorization";
import { acknowledgeChange, readChanges, type ChangesCaller, type ChangesHttpOut } from "@/lib/changes/changesHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: ChangesHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

async function caller(request: NextRequest, route: string): Promise<ChangesCaller | null> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "release_gate:read", route, allowApiKey: false });
  if (!p || !p.role) return null;
  return { organizationId: p.organizationId, userId: p.userId, isAdmin: isWorkspaceAdminRole(p.role) };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await caller(request, "GET /api/desktop/changes");
  if (!c) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  return send(await readChanges(c));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const c = await caller(request, "POST /api/desktop/changes");
  if (!c) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  const body = await request.json().catch(() => null);
  return send(await acknowledgeChange(c, body && typeof body === "object" ? body as { observedChangeId?: unknown; note?: unknown } : null));
}
