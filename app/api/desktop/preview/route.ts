/**
 * GET /api/desktop/preview
 *
 * What the desktop app's preview window may open: whether it is on for the workspace, the registered
 * addresses (V19 Hosting apps and pull request previews, V19 Watch checks, hosts an admin added) with the
 * commit V19 Hosting reports live on each, and the recent visits recorded as evidence. Any accepted
 * workspace member can read it. The native window applies the same host rule again.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { listPreviewTargets, listPreviewVisits, readPreviewPolicy } from "@/lib/preview/previewStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/preview", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const organizationId = String(session.organizationId);
  try {
    const policy = await readPreviewPolicy(organizationId);
    const [targets, visits] = await Promise.all([policy.enabled ? listPreviewTargets(organizationId, policy) : Promise.resolve([]), listPreviewVisits(organizationId, String(session.userId))]);
    return NextResponse.json({ ok: true, data: { enabled: policy.enabled, screenshots: policy.enabled && policy.screenshots, canManage: session.role === "owner" || session.role === "admin", targets, visits } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "preview_unavailable" }, { status: 503, headers: noStore });
  }
}
