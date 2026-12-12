/**
 * POST /api/control/v19-helper — the V19 AI helper on every cockpit page.
 * Body {question, path, history?}. Any signed-in workspace member. Read-only: it answers,
 * suggests a page and drafts a request for the Agent; it changes nothing. $0 per question
 * (V19's own model on V19's server, else the docs answer). See lib/v19Helper/helperServer.ts.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { answerCockpitHelper, helperRateLimited, readHelperBody } from "@/lib/v19Helper/helperServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.sessionUserId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  if (helperRateLimited(String(c.sessionUserId))) return NextResponse.json({ ok: false, error: "Too many questions in a minute. Try again shortly." }, { status: 429, headers: noStore });
  const body = readHelperBody(await request.json().catch(() => null));
  if (!body) return NextResponse.json({ ok: false, error: "invalid_request" }, { status: 400, headers: noStore });
  const out = await answerCockpitHelper(body);
  if (!out.ok) return NextResponse.json({ ok: false, error: out.error }, { status: out.status, headers: noStore });
  return NextResponse.json(out, { headers: noStore });
}
