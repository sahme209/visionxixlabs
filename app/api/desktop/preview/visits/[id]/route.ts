/**
 * PATCH /api/desktop/preview/visits/{id}  { note: string | null }
 *
 * The person who took a look in the preview window says, in a few words, what they checked ("checkout
 * totals with tax, mobile menu"). Only their own look, only within a day of it ending, at most 280
 * characters, never anything that looks like a password or key. Empty clears it. The note is evidence in
 * their words: it is audited (preview.note_recorded) and goes into the release evidence pack. It approves nothing.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { saveLookNote } from "@/lib/preview/previewStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "PATCH /api/desktop/preview/visits/[id]", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const { id } = await context.params;
  if (!ID_RE.test(id)) return NextResponse.json({ ok: false, error: "visit_not_found" }, { status: 404, headers: noStore });
  const text = await request.text().catch(() => "");
  if (text.length > 4096) return NextResponse.json({ ok: false, error: "note_too_long" }, { status: 413, headers: noStore });
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { /* invalid */ }
  const result = await saveLookNote({ organizationId: String(session.organizationId), userId: String(session.userId), visitId: id, body, correlationId: request.headers.get("x-correlation-id") });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status, headers: noStore });
  return NextResponse.json({ ok: true, data: { visit: result.visit } }, { headers: noStore });
}
