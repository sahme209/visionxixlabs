/**
 * GET /api/control/hosting/apps/<appId>/events?range=24h|7d|30d&environmentId=<id>|all
 * Custom events of one app (sent by its pages with v19.track()): counts per name against the period before, the
 * pages each happened on and the most common property values. Defaults to the app's most production-like environment.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { ANALYTICS_RANGES, type AnalyticsRange } from "@/lib/hosting/hostingAnalytics";
import { appEvents } from "@/lib/hosting/hostingEventsStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const { appId } = await params;
  const r = request.nextUrl.searchParams.get("range");
  const range: AnalyticsRange = r && r in ANALYTICS_RANGES ? (r as AnalyticsRange) : "7d";
  const env = request.nextUrl.searchParams.get("environmentId");
  try {
    const data = await appEvents(String(c.organizationId), appId, range, env === "all" ? "all" : env && /^[A-Za-z0-9_-]{1,64}$/.test(env) ? env : null);
    if (!data) return NextResponse.json({ ok: false, error: "app_not_found" }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data: { ...data, origin: request.nextUrl.origin } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
