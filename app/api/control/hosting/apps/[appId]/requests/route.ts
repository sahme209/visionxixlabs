/**
 * GET /api/control/hosting/apps/<appId>/requests?range=1h|24h|3d&status=all|5xx|4xx|slow&environment=<id>|previews|all&find=<text>&before=<id>
 * One app's request log, newest first, 200 at a time: every server error and slow request the servers kept and a
 * sample of the rest, with a sentence on how much of the period that is. `find` takes a status ("502", "5xx"),
 * a method ("POST") or text in the path.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { parseRequestFilters } from "@/lib/hosting/hostingRequestLog";
import { appRequests } from "@/lib/hosting/hostingRequestLogStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const { appId } = await params;
  try {
    const data = await appRequests(String(c.organizationId), appId, parseRequestFilters(request.nextUrl.searchParams));
    if (!data) return NextResponse.json({ ok: false, error: "app_not_found" }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
