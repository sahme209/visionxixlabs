/**
 * GET /api/desktop/promotion-diff?from=<environmentId>&to=<environmentId>&repository=<owner/repo>
 *
 * Desktop Deployments → Runs → Compare environments (lib/promotionDiff): what differs between two
 * environments for one repository before a promotion (commits, migrations read by the Undo check, flags,
 * secret names and versions, the target's change window). Any accepted workspace member can read it, like
 * the runs list; it carries names, versions and commits, never a secret value. Read-only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readPromotionDiff } from "@/lib/promotionDiff/promotionDiffRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/promotion-diff", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const p = request.nextUrl.searchParams;
  const from = p.get("from") ?? ""; const to = p.get("to") ?? ""; const repository = (p.get("repository") ?? "").slice(0, 200);
  if (!ID.test(from) || !ID.test(to) || !repository) return NextResponse.json({ ok: false, error: "invalid_request" }, { status: 400, headers: noStore });
  try {
    const result = await readPromotionDiff(String(session.organizationId), { fromEnvironmentId: from, toEnvironmentId: to, repository });
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.error === "environment_not_found" ? 404 : 400, headers: noStore });
    return NextResponse.json({ ok: true, data: { diff: result.diff } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "promotion_diff_unavailable" }, { status: 503, headers: noStore });
  }
}
