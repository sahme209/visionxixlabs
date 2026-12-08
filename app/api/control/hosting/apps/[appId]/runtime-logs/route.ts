/**
 * GET /api/control/hosting/apps/<appId>/runtime-logs?range=1h|24h|3d&level=all|error|warn&environment=<id>|previews|all&find=<words>&before=<cursor>&around=<ms>&slot=<slot>&issue=<fingerprint>
 * What one app printed, newest first, 200 at a time: up to 60 lines a minute per environment (errors first, secrets
 * masked) plus a marker for any left out, with a sentence on how much that is. `around` + `slot` read the 30 seconds
 * either side of one request.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { parseRuntimeFilters } from "@/lib/hosting/hostingRuntimeLog";
import { appRuntimeLogs } from "@/lib/hosting/hostingRuntimeLogStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const { appId } = await params;
  try {
    const data = await appRuntimeLogs(String(c.organizationId), appId, parseRuntimeFilters(request.nextUrl.searchParams));
    if (!data) return NextResponse.json({ ok: false, error: "app_not_found" }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
