/**
 * GET /api/v1/compliance/regulator-pack?framework=dora|sox|soc2|pci|iso27001|hipaa|hitrust|nist80053&from=&to=
 * Change-management evidence mapped to one framework's controls: coverage per control, the exact
 * exception rows, governed (non-code) changes and changes seen outside V19, with a SHA-256 digest.
 * Scope: audit:read. from/to are YYYY-MM-DD, at most 366 days (default the last 90 days).
 */
import { clientIp } from "@/lib/http/clientIp";
import { NextResponse, type NextRequest } from "next/server";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { parseRange } from "@/lib/compliance/changeReport";
import { isRegulatorFramework, REGULATOR_FRAMEWORKS } from "@/lib/compliance/regulatorPack";
import { readRegulatorPack } from "@/lib/compliance/regulatorPackRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const noStore = { "cache-control": "private, no-store" };

export async function GET(req: NextRequest) {
  const auth = await authenticateApiKey({ authorizationHeader: req.headers.get("authorization"), sourceIp: clientIp(req) ?? null, requiredScope: "audit:read", correlationId: `v1_regulator_pack_${Date.now().toString(36)}`, route: "GET /api/v1/compliance/regulator-pack" });
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.reason }, { status: auth.httpStatus, headers: noStore });
  const framework = req.nextUrl.searchParams.get("framework");
  if (!isRegulatorFramework(framework)) return NextResponse.json({ ok: false, error: "invalid_framework", allowed: REGULATOR_FRAMEWORKS }, { status: 400, headers: noStore });
  const range = parseRange(req.nextUrl.searchParams.get("from"), req.nextUrl.searchParams.get("to"), new Date());
  if (!range) return NextResponse.json({ ok: false, error: "invalid_range", message: "Use from and to as YYYY-MM-DD, at most 366 days apart." }, { status: 400, headers: noStore });
  try {
    const pack = await readRegulatorPack(auth.organizationId, framework, range.from, range.to);
    return NextResponse.json({ ok: true, data: pack }, { headers: { ...noStore, "x-v19-pack-digest": pack.digest } });
  } catch {
    return NextResponse.json({ ok: false, error: "evidence_unavailable" }, { status: 503, headers: noStore });
  }
}
