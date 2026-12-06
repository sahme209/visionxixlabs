/**
 * GET /api/desktop/preview/visits/{id}/screenshots/{position}
 *
 * One picture kept with a preview visit, for any accepted member of the workspace the visit belongs to:
 * { dataBase64, sha256, path }. The desktop app shows it beside the visit on the approval.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readPreviewScreenshot } from "@/lib/preview/previewStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export async function GET(request: NextRequest, context: { params: Promise<{ id: string; position: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/preview/visits/[id]/screenshots/[position]", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const { id, position } = await context.params;
  const picture = ID_RE.test(id) && /^[1-9]$/.test(position) ? await readPreviewScreenshot(String(session.organizationId), id, Number(position)) : null;
  if (!picture) return NextResponse.json({ ok: false, error: "screenshot_not_found" }, { status: 404, headers: noStore });
  return NextResponse.json({ ok: true, data: { dataBase64: Buffer.from(picture.data).toString("base64"), sha256: picture.sha256, path: picture.path } }, { headers: noStore });
}
