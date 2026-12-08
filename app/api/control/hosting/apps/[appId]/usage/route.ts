/**
 * GET /api/control/hosting/apps/<appId>/usage?range=7d|30d|90d
 * Usage of one app, like Vercel's Usage page: requests, data sent, errors, deploys and build time, by day and by
 * environment. V19 runs on the workspace's own servers, so nothing here is billed and no price is shown.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { USAGE_RANGES, type UsageRange } from "@/lib/hosting/hostingUsage";
import { appUsage } from "@/lib/hosting/hostingUsageStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const { appId } = await params;
  const r = request.nextUrl.searchParams.get("range");
  const range: UsageRange = r && r in USAGE_RANGES ? (r as UsageRange) : "30d";
  try {
    const data = await appUsage(String(c.organizationId), appId, range);
    if (!data) return NextResponse.json({ ok: false, error: "app_not_found" }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
