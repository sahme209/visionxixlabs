/**
 * GET/POST /api/desktop/evidence-schedules — scheduled evidence delivery in the desktop app (Settings →
 * Audit), with the same rules as the cockpit (lib/compliance/evidenceScheduleServer.ts). Desktop sessions only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { canReadAuditEvidence } from "@/lib/auth/platformAdmin";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readEvidenceSchedules, writeEvidenceSchedules, type EvidenceHttpOut } from "@/lib/compliance/evidenceScheduleServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: EvidenceHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

export async function GET(request: NextRequest): Promise<NextResponse> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "release_gate:read", route: "GET /api/desktop/evidence-schedules", allowApiKey: false });
  if (!p) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  if (!canReadAuditEvidence({ email: undefined, roles: p.role ? [p.role] : [] })) return send({ status: 403, body: { ok: false, error: "audit_access_required" } });
  return send(await readEvidenceSchedules(p.organizationId, request.nextUrl.searchParams));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "release_gate:read", route: "POST /api/desktop/evidence-schedules", allowApiKey: false });
  if (!p) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  const body = await request.json().catch(() => null);
  return send(await writeEvidenceSchedules({ organizationId: p.organizationId, userId: p.userId }, body && typeof body === "object" ? body : null));
}
