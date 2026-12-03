/**
 * POST /api/control/hosting/apps/<appId>/deploy   { environmentId, ref, refKind?: "branch"|"tag", promotedFromExecutionId?, changeTicket?, stabilityReason? }
 * Header: Idempotency-Key. Deploys (or promotes) the app into one environment as the signed-in person, through
 * the same governed deploy as the desktop app: approvals, freezes, change tickets, branch policies and audit all
 * apply. The emergency bypass is not available here.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { runGovernedDeploy } from "@/lib/releaseops/governedDeploy";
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
  const app = /^[A-Za-z0-9_-]{1,64}$/.test(appId) ? await prisma.hostingApp.findFirst({ where: { id: appId, organizationId }, select: { repositoryFullName: true } }).catch(() => undefined) : null;
  if (app === undefined) return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503 });
  if (!app) return NextResponse.json({ ok: false, error: "app_not_found" }, { status: 404 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const environmentId = typeof body?.environmentId === "string" ? body.environmentId : "";
  const ref = typeof body?.ref === "string" && body.ref.trim() ? body.ref.trim().slice(0, 250) : "main";
  const target = environmentId ? await prisma.hostingTarget.findFirst({ where: { appId, organizationId, environmentId }, select: { id: true } }).catch(() => null) : null;
  if (!target) return NextResponse.json({ ok: false, error: "app_not_in_environment" }, { status: 409 });
  const inner = new Request(request.url, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": request.headers.get("idempotency-key") ?? "" },
    signal: request.signal,
    body: JSON.stringify({
      repositoryFullName: app.repositoryFullName, environmentId, sourceRef: ref, sourceKind: body?.refKind === "tag" ? "tag" : "branch",
      ...(typeof body?.promotedFromExecutionId === "string" ? { promotedFromExecutionId: body.promotedFromExecutionId } : {}),
      ...(typeof body?.changeTicket === "string" ? { changeTicket: body.changeTicket } : {}),
      ...(typeof body?.stabilityReason === "string" ? { stabilityReason: body.stabilityReason } : {}),
    }),
  }) as unknown as NextRequest;
  return runGovernedDeploy(inner, actor.actor, (profile) => createCockpitGithubWriteGuard(inner, { organizationId, userId }, profile));
}
