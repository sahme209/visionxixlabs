/**
 * POST /api/control/hosting/apps/<appId>/rollback   { executionId, changeTicket? }   Header: Idempotency-Key
 * Runs an earlier successful deployment of this app again in its environment: the exact image (for server
 * builds, the exact image the server built). Same rules as the desktop Rollback: approvals and change tickets apply.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { runGovernedRollback } from "@/lib/releaseops/governedRollback";
import { createCockpitGithubWriteGuard, resolveCockpitDeployActor } from "@/lib/hosting/cockpitDeployAuthority";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  const organizationId = String(c.organizationId), userId = String(c.userId);
  const actor = await resolveCockpitDeployActor(organizationId, userId);
  if (!actor.ok) return NextResponse.json({ ok: false, error: actor.error }, { status: actor.status });
  const { appId } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const executionId = typeof body?.executionId === "string" ? body.executionId : "";
  // The deployment must belong to this app.
  const rollout = /^[A-Za-z0-9_-]{1,64}$/.test(appId) && executionId ? await prisma.hostingRollout.findFirst({ where: { appId, organizationId, executionId }, select: { id: true } }).catch(() => undefined) : null;
  if (rollout === undefined) return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503 });
  if (!rollout) return NextResponse.json({ ok: false, error: "rollback_target_not_found" }, { status: 404 });
  const inner = new Request(request.url, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": request.headers.get("idempotency-key") ?? "" },
    signal: request.signal,
    body: JSON.stringify({ executionId, ...(typeof body?.changeTicket === "string" ? { changeTicket: body.changeTicket } : {}) }),
  }) as unknown as NextRequest;
  return runGovernedRollback(inner, { organizationId, userId, source: "dashboard" }, () => createCockpitGithubWriteGuard(inner, { organizationId, userId }));
}
