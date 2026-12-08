/**
 * GET /api/v1/hosting/apps/{app}/releases?environment=&limit= — the app's releases, newest first: where each stands
 * (live, rolling_out, building, failed, replaced, removed), its commit and title, who started it and its health next
 * to the release before (what `vxl host ls` prints). {app} and environment are slugs or ids; limit 1–50 (20).
 *
 * Auth: Bearer API key with `hosting:read`. Read-only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { parseLimit, parseRef, RELEASES_DEFAULT, RELEASES_MAX } from "@/lib/hosting/hostingApi";
import { listHostingReleases } from "@/lib/hosting/hostingApiStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ app: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "hosting:read", "GET /api/v1/hosting/apps/{app}/releases");
  if (auth instanceof NextResponse) return auth;
  const { app } = await params;
  const q = req.nextUrl.searchParams;
  const envRaw = q.get("environment");
  const environment = envRaw ? parseRef(envRaw) : null;
  if (envRaw && !environment) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404, headers: noStore });
  try {
    const result = await listHostingReleases(auth.organizationId, app, { environment, limit: parseLimit(q.get("limit"), RELEASES_DEFAULT, RELEASES_MAX) });
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data: { app: result.app, releases: result.releases } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
