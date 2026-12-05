/**
 * GET/POST /api/control/setup-assist — "Let the Agent set this up" for cockpit forms.
 * GET ?task=<id>: is it available here and what does one use cost (never charges).
 * POST {action:"propose", task, request, options}: one governed AI call that proposes values for the form.
 * POST {action:"used"|"discarded", task, proposalId}: records what the person did with the proposal.
 * Any workspace member; the form's own save still checks the person's role.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { readSetupAssist, writeSetupAssist, type SetupCaller, type SetupHttpOut } from "@/lib/setupAssist/setupAssistHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: SetupHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });

async function caller(): Promise<SetupCaller | null> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.sessionUserId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.sessionUserId), surface: "cockpit" };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await caller();
  if (!c) return send({ status: 403, body: { ok: false, error: "workspace_membership_required" } });
  return send(await readSetupAssist(c, request.nextUrl.searchParams.get("task")));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return send({ status: 403, body: { ok: false, error: "cross_origin_refused" } });
  const c = await caller();
  if (!c) return send({ status: 403, body: { ok: false, error: "workspace_membership_required" } });
  const body = await request.json().catch(() => null);
  return send(await writeSetupAssist(c, body && typeof body === "object" && !Array.isArray(body) ? body : null));
}
