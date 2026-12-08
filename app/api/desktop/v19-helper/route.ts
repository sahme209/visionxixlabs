/**
 * POST /api/desktop/v19-helper — the V19 AI helper in the desktop app before V19 AI is set up on
 * the device. Body {question, view, history?, onScreen?}. With mode "docs" it only returns the docs
 * sentences for the question, so V19 AI on the device answers from them in its own words. Desktop sessions only. Read-only: it answers,
 * suggests a page and drafts a request for the Agent; it changes nothing. $0 per question (V19's own
 * model on V19's server, else the docs answer). See lib/v19Helper/helperServer.ts.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { DESKTOP_HELPER_PAGES } from "@/lib/v19Helper/desktopHelperPages";
import { helperPageFor } from "@/lib/v19Helper/helperKernel";
import { answerDesktopHelper, helperDocsForQuestion, helperRateLimited, readDesktopHelperBody } from "@/lib/v19Helper/helperServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function POST(request: NextRequest): Promise<NextResponse> {
  const p = await resolveRequestDesktopSession(request, { requiredScope: "release_gate:read", route: "POST /api/desktop/v19-helper", allowApiKey: false });
  if (!p) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  if (helperRateLimited(String(p.userId))) return NextResponse.json({ ok: false, error: "Too many questions in a minute. Try again shortly." }, { status: 429, headers: noStore });
  const body = readDesktopHelperBody(await request.json().catch(() => null));
  if (!body) return NextResponse.json({ ok: false, error: "invalid_request" }, { status: 400, headers: noStore });
  if (body.docsOnly) return NextResponse.json({ ok: true, data: { docs: helperDocsForQuestion(body.question, helperPageFor(body.view, DESKTOP_HELPER_PAGES)) } }, { headers: noStore });
  const out = await answerDesktopHelper(body);
  if (!out.ok) return NextResponse.json({ ok: false, error: out.error }, { status: out.status, headers: noStore });
  return NextResponse.json({ ok: true, data: { reply: out.reply, source: out.source, sources: out.sources ?? [] } }, { headers: noStore });
}
