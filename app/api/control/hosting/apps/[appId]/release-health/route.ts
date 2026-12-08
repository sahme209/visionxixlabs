/**
 * GET /api/control/hosting/apps/<appId>/release-health
 *     For the app's newest releases that served an environment on their own: error lines an hour and the share of
 *     5xx answers while live, next to the release before, and the kinds of error first seen in each. Read-only.
 */
import { NextResponse } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { appReleaseHealth } from "@/lib/hosting/hostingReleaseHealthStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(_request: Request, { params }: { params: Promise<{ appId: string }> }) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const { appId } = await params;
  try {
    const data = await appReleaseHealth(String(c.organizationId), appId);
    if (!data) return NextResponse.json({ ok: false, error: "app_not_found" }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data: { releases: data } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
