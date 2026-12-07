/**
 * GET /api/desktop/rule-cover
 *
 * What the desktop app's Cover picture draws (Settings → Environments): every repository, every
 * environment and every branch deploy rule between them. Any accepted workspace member can read it, like
 * the list of branch deploy rules. Read-only.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { readRuleCover } from "@/lib/releaseops/ruleCoverRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/rule-cover", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const data = await readRuleCover(String(session.organizationId)).catch(() => null);
  if (!data) return NextResponse.json({ ok: false, error: "rule_cover_unavailable" }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data: { ...data, readAt: new Date().toISOString() } }, { headers: noStore });
}
