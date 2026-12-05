/**
 * GET /api/v1/compliance/evidence-schedules               — evidence schedules and recent deliveries
 * GET /api/v1/compliance/evidence-schedules?deliveryId=<id> — one delivered regulator pack with its RS256
 *                                                          signature over the digest (verify at <issuer>/jwks)
 *
 * Read-only; schedules are managed in the cockpit or desktop app. Scope: audit:read.
 */
import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "@/lib/http/clientIp";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { readEvidenceSchedules } from "@/lib/compliance/evidenceScheduleServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(req: NextRequest) {
  const auth = await authenticateApiKey({
    authorizationHeader: req.headers.get("authorization"), sourceIp: clientIp(req) ?? null, requiredScope: "audit:read",
    correlationId: `v1_evidence_${Date.now().toString(36)}`, route: "GET /api/v1/compliance/evidence-schedules",
  });
  if (!auth.ok) {
    const headers: Record<string, string> = { ...noStore };
    if (typeof auth.retryAfterSeconds === "number") headers["Retry-After"] = String(auth.retryAfterSeconds);
    return NextResponse.json({ ok: false, error: auth.reason, ...(auth.requiredScope ? { requiredScope: auth.requiredScope } : {}) }, { status: auth.httpStatus, headers });
  }
  const out = await readEvidenceSchedules(auth.organizationId, req.nextUrl.searchParams);
  return NextResponse.json(out.body, { status: out.status, headers: noStore });
}
