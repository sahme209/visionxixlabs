/**
 * POST /api/desktop/preview/visits
 *
 * The desktop app reports one finished look at a registered address in the preview window: the host, when
 * it started and ended, the pages (paths only), any navigation the window refused, and optionally the
 * deploy approval it was opened from. The server checks the host is registered now, reads which commit
 * V19 Hosting reports live there, and stores the visit as evidence with an audit entry. It grants nothing:
 * an approval never requires a visit and a visit never approves.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { recordPreviewVisit } from "@/lib/preview/previewStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/preview/visits", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const text = await request.text().catch(() => "");
  if (text.length > 64 * 1024) return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413, headers: noStore });
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { /* invalid */ }
  const result = await recordPreviewVisit({ organizationId: String(session.organizationId), userId: String(session.userId), body, correlationId: request.headers.get("x-correlation-id") });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status, headers: noStore });
  return NextResponse.json({ ok: true, data: { visit: result.visit } }, { headers: noStore });
}
