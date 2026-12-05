/**
 * GET/POST /api/desktop/audit/retention — the desktop app's audit retention and legal holds, with the
 * same rules as the cockpit (lib/audit/retentionServer.ts). Desktop sessions only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { canReadAuditEvidence } from "@/lib/auth/platformAdmin";
import { readRetention, writeRetention, type RetentionHttpOut } from "@/lib/audit/retentionServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: RetentionHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

export async function GET(request: NextRequest): Promise<NextResponse> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "release_gate:read", route: "GET /api/desktop/audit/retention", allowApiKey: false });
  if (!p) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  if (!canReadAuditEvidence({ email: undefined, roles: p.role ? [p.role] : [] })) return send({ status: 403, body: { ok: false, error: "audit_access_required" } });
  return send(await readRetention(p.organizationId));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "release_gate:read", route: "POST /api/desktop/audit/retention", allowApiKey: false });
  if (!p) return send({ status: 401, body: { ok: false, error: "desktop_session_required" } });
  const body = await request.json().catch(() => null);
  return send(await writeRetention({ organizationId: p.organizationId, userId: p.userId }, body && typeof body === "object" ? body : null));
}
