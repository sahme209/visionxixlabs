/**
 * GET /api/v1/insights/downtime-avoided?from=&to=&costPerHour=&outageHours=&changeFailureRate=
 * What V19's gates saved, valued with your own numbers: changes stopped and never shipped (at your
 * change failure rate) and regressions halted at a small stage (the share of the fleet never exposed),
 * times your recovery time and your cost of an hour of downtime. Refused deployments are counted, not
 * valued. Recovery time and failure rate are measured from your history unless you supply them.
 * Scope: audit:read. from/to are YYYY-MM-DD, at most 366 days (default the last 90 days).
 */
import { clientIp } from "@/lib/http/clientIp";
import { NextResponse, type NextRequest } from "next/server";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { parseRange } from "@/lib/compliance/changeReport";
import { parseDowntimeParams, readDowntimeAvoided } from "@/lib/insights/downtimeAvoidedRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "cache-control": "private, no-store" };

export async function GET(req: NextRequest) {
  const auth = await authenticateApiKey({ authorizationHeader: req.headers.get("authorization"), sourceIp: clientIp(req) ?? null, requiredScope: "audit:read", correlationId: `v1_downtime_${Date.now().toString(36)}`, route: "GET /api/v1/insights/downtime-avoided" });
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.reason }, { status: auth.httpStatus, headers: noStore });
  const range = parseRange(req.nextUrl.searchParams.get("from"), req.nextUrl.searchParams.get("to"), new Date());
  if (!range) return NextResponse.json({ ok: false, error: "invalid_range", message: "Use from and to as YYYY-MM-DD, at most 366 days apart." }, { status: 400, headers: noStore });
  const params = parseDowntimeParams(req.nextUrl.searchParams);
  if (!params) return NextResponse.json({ ok: false, error: "invalid_inputs", message: "costPerHour (dollars, required), outageHours (0–720) and changeFailureRate (0–1) must be numbers." }, { status: 400, headers: noStore });
  try {
    const result = await readDowntimeAvoided(auth.organizationId, { ...range, ...params });
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error, message: result.message }, { status: 422, headers: noStore });
    return NextResponse.json({ ok: true, data: result.report }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "history_unavailable" }, { status: 503, headers: noStore });
  }
}
