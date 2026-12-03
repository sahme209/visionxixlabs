/**
 * GET  /api/control/hosting/rollouts/<id>/logs?after=<lineId>&stream=all|build|deploy|app
 *      Build output, rollout steps and app output of one rollout, oldest first, after the given line.
 * POST /api/control/hosting/rollouts/<id>/logs   Stream the running app's output for the next 2 minutes.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { rolloutLogs, watchRolloutLogs } from "@/lib/hosting/hostingApps";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

async function member() {
  const c = await currentContext();
  return c.isAuthenticated && c.organizationId && c.userId && c.roles.length ? String(c.organizationId) : null;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ rolloutId: string }> }) {
  const organizationId = await member();
  if (!organizationId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const { rolloutId } = await params;
  const afterText = request.nextUrl.searchParams.get("after") ?? "0";
  const after = /^[0-9]{1,19}$/.test(afterText) ? BigInt(afterText) : BigInt(0);
  const streamParam = request.nextUrl.searchParams.get("stream") ?? "all";
  const stream = streamParam === "build" || streamParam === "deploy" || streamParam === "app" ? streamParam : "all";
  try {
    const result = await rolloutLogs(organizationId, rolloutId, after, stream);
    if (!result) return NextResponse.json({ ok: false, error: "rollout_not_found" }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data: result }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ rolloutId: string }> }) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const organizationId = await member();
  if (!organizationId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const { rolloutId } = await params;
  try {
    const ok = await watchRolloutLogs(organizationId, rolloutId);
    return ok ? NextResponse.json({ ok: true }, { headers: noStore }) : NextResponse.json({ ok: false, error: "not_running" }, { status: 409, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
