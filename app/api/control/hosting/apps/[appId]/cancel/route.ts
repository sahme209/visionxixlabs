/**
 * POST /api/control/hosting/apps/<appId>/cancel   { rolloutId, note? }
 * Cancels a deploy of this app that is still in progress (queued, building, downloading or starting).
 * Members who may deploy; audited as hosting.deploy_cancelled. The previous version keeps serving.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { resolveCockpitDeployActor } from "@/lib/hosting/cockpitDeployAuthority";
import { cancelRollout } from "@/lib/hosting/hostingStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const STATUS: Record<string, number> = { rollout_not_found: 404, not_in_progress: 409, rollout_changed: 409 };

export async function POST(request: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401, headers: noStore });
  const ctx = { organizationId: String(c.organizationId), userId: String(c.userId) };
  const actor = await resolveCockpitDeployActor(ctx.organizationId, ctx.userId);
  if (!actor.ok) return NextResponse.json({ ok: false, error: actor.error }, { status: actor.status, headers: noStore });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const { appId } = await params;
  try {
    const result = await cancelRollout(ctx, appId, body?.rolloutId, body?.note);
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: STATUS[result.error] ?? 400, headers: noStore });
    return NextResponse.json({ ok: true, data: { status: result.status, effect: result.effect } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
