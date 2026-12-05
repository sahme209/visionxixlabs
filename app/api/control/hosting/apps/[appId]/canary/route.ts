/**
 * POST /api/control/hosting/apps/<appId>/canary   { rolloutId, action: "promote" | "advance" | "rollback" }
 * Acts on a release in a gradual rollout: give it all traffic, move it to its next step, or roll it back
 * (all traffic back on the live version). Members who may deploy; audited with who did it.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { resolveCockpitDeployActor } from "@/lib/hosting/cockpitDeployAuthority";
import { canaryAction } from "@/lib/hosting/hostingCanaryStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const STATUS: Record<string, number> = { rollout_not_found: 404, canary_not_running: 409, canary_last_step: 409, canary_changed: 409 };

export async function POST(request: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401, headers: noStore });
  const ctx = { organizationId: String(c.organizationId), userId: String(c.userId) };
  const actor = await resolveCockpitDeployActor(ctx.organizationId, ctx.userId);
  if (!actor.ok) return NextResponse.json({ ok: false, error: actor.error }, { status: actor.status, headers: noStore });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const action = body?.action;
  if (action !== "promote" && action !== "advance" && action !== "rollback") return NextResponse.json({ ok: false, error: "invalid_action" }, { status: 400, headers: noStore });
  const { appId } = await params;
  try {
    const result = await canaryAction(ctx, appId, body?.rolloutId, action);
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: STATUS[result.error] ?? 400, headers: noStore });
    return NextResponse.json({ ok: true, data: { state: result.state, percent: result.percent } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
