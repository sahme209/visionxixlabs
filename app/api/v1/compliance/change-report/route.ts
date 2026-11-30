/**
 * GET /api/v1/compliance/change-report — change-management report for GRC tools.
 * Scope: audit:read. Query: from, to (YYYY-MM-DD, at most 366 days), format=csv|json (default json).
 */
import { clientIp } from "@/lib/http/clientIp";
import { NextResponse, type NextRequest } from "next/server";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { changeReportCsv, parseRange } from "@/lib/compliance/changeReport";
import { readChangeReport } from "@/lib/compliance/changeReportRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const auth = await authenticateApiKey({ authorizationHeader: req.headers.get("authorization"), sourceIp: clientIp(req) ?? null, requiredScope: "audit:read", correlationId: `v1_change_report_${Date.now().toString(36)}`, route: "GET /api/v1/compliance/change-report" });
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.reason }, { status: auth.httpStatus });
  const range = parseRange(req.nextUrl.searchParams.get("from"), req.nextUrl.searchParams.get("to"), new Date());
  if (!range) return NextResponse.json({ ok: false, error: "invalid_range", message: "Use from and to as YYYY-MM-DD, at most 366 days apart." }, { status: 400 });
  const report = await readChangeReport(auth.organizationId, range.from, range.to);
  if (req.nextUrl.searchParams.get("format") === "csv") return new Response(changeReportCsv(report), { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "private, no-store", "x-v19-report-digest": report.digest } });
  return NextResponse.json({ ok: true, data: report }, { headers: { "cache-control": "private, no-store" } });
}
