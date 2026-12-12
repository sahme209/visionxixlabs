/**
 * GET /api/v1/hosting/apps/{app}/releases/{id} — one release in full (what `vxl host inspect` prints): where it
 * stands, its address when it serves, its health next to the release before, what changed since that release (from
 * GitHub; "not known" when GitHub can't be asked) and, when it failed, why in plain words.
 *
 * Auth: Bearer API key with `hosting:read`. Read-only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { getHostingRelease } from "@/lib/hosting/hostingApiStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ app: string; id: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "hosting:read", "GET /api/v1/hosting/apps/{app}/releases/{id}");
  if (auth instanceof NextResponse) return auth;
  const { app, id } = await params;
  try {
    const result = await getHostingRelease(auth.organizationId, app, id);
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data: { app: result.app, release: result.release } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
