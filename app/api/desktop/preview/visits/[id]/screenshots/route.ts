/**
 * POST /api/desktop/preview/visits/{id}/screenshots
 *
 * The desktop app files one picture of a page for a preview visit the same person just recorded:
 * { path, takenAt, width, height, dataBase64 } where the data is a JPEG the app shrank from the preview
 * window's own picture of its page. Kept only when the workspace switched pictures on, for a few minutes
 * after the visit, at most six per visit. The server computes the SHA-256 it stores and audits.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { PREVIEW_MAX_SCREENSHOT_BYTES } from "@/lib/preview/previewKernel";
import { recordPreviewScreenshot } from "@/lib/preview/previewStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/preview/visits/[id]/screenshots", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const { id } = await context.params;
  if (!ID_RE.test(id)) return NextResponse.json({ ok: false, error: "visit_not_found" }, { status: 404, headers: noStore });
  const text = await request.text().catch(() => "");
  // Base64 of the largest picture plus the few small fields beside it.
  if (text.length > Math.ceil(PREVIEW_MAX_SCREENSHOT_BYTES / 3) * 4 + 2048) return NextResponse.json({ ok: false, error: "screenshot_too_large" }, { status: 413, headers: noStore });
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { /* invalid */ }
  const result = await recordPreviewScreenshot({ organizationId: String(session.organizationId), userId: String(session.userId), visitId: id, body });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status, headers: noStore });
  return NextResponse.json({ ok: true, data: { screenshot: result.screenshot } }, { headers: noStore });
}
