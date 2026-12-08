/**
 * GET /api/control/hosting/apps/<appId>/activity?before=<ISO time>
 * One app's activity, newest first, 100 at a time: deploys and every change to its settings, variables, scaling,
 * Git, alerts and previews, with who did it. `next` is the `before` of the following page (null at the end).
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { appActivity } from "@/lib/hosting/hostingActivityStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const { appId } = await params;
  const b = request.nextUrl.searchParams.get("before");
  const before = b && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(b) && !Number.isNaN(Date.parse(b)) ? new Date(b) : null;
  try {
    const data = await appActivity(String(c.organizationId), appId, before);
    if (!data) return NextResponse.json({ ok: false, error: "app_not_found" }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
