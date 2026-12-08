/**
 * GET /api/control/hosting/apps/<appId>/release-changes?release=<id>[&against=<id>]
 *     What changed in a release: the commits and files between it and the release before it in the same
 *     environment, or the named release of the same app (a rollback's target). Read from GitHub; read-only.
 */
import { NextResponse } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { releaseChanges } from "@/lib/hosting/hostingReleaseChangesStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: Request, { params }: { params: Promise<{ appId: string }> }) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const { appId } = await params;
  const url = new URL(request.url);
  const release = url.searchParams.get("release") ?? "";
  const against = url.searchParams.get("against");
  try {
    const data = await releaseChanges(String(c.organizationId), appId, release, against || null);
    if (!data) return NextResponse.json({ ok: false, error: "release_not_found" }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
