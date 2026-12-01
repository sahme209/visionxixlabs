/**
 * GET /api/v1/slo — error budget health for every environment with an SLO: target, window, verdict, whether
 * production deploys are blocked, each service's availability, remaining budget and burn, and the resets in
 * the window. For dashboards and status pages. Auth: Bearer API key with `slo:report`.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { readSloHealth } from "@/lib/slo/sloHealth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "slo:report", "GET /api/v1/slo");
  if (auth instanceof NextResponse) return auth;
  const health = await readSloHealth(auth.organizationId, new Date());
  if (!health) return NextResponse.json({ ok: false, error: "slo_storage_unavailable" }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data: health }, { headers: noStore });
}
