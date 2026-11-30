/**
 * GET /api/v1/insights/delivery — delivery metrics per repository for BI tools.
 * Scope: pipeline:read. Query: windowDays=7..90 (default 30), format=csv|json (or Accept: text/csv).
 */
import { clientIp } from "@/lib/http/clientIp";
import { NextResponse, type NextRequest } from "next/server";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { deliveryCsv, parseWindowDays } from "@/lib/releaseops/deliveryByRepository";
import { readDeliveryByRepository } from "@/lib/releaseops/deliveryByRepositoryRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const auth = await authenticateApiKey({ authorizationHeader: req.headers.get("authorization"), sourceIp: clientIp(req) ?? null, requiredScope: "pipeline:read", correlationId: `v1_delivery_${Date.now().toString(36)}`, route: "GET /api/v1/insights/delivery" });
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.reason }, { status: auth.httpStatus });
  const windowDays = parseWindowDays(req.nextUrl.searchParams.get("windowDays"));
  if (windowDays === null) return NextResponse.json({ ok: false, error: "invalid_window_days", message: "windowDays must be a whole number from 7 to 90." }, { status: 400 });
  const data = await readDeliveryByRepository(auth.organizationId, windowDays);
  const csv = req.nextUrl.searchParams.get("format") === "csv" || (req.headers.get("accept") ?? "").includes("text/csv");
  if (csv) return new Response(deliveryCsv(data.repositories, windowDays), { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "private, no-store", "x-v19-truncated": String(data.truncated) } });
  return NextResponse.json({ ok: true, data: { windowDays, ...data, leadTime: "exact_commit_only" } }, { headers: { "cache-control": "private, no-store" } });
}
