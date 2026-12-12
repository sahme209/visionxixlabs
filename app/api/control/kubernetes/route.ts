/**
 * GET  /api/control/kubernetes  Live status of every cluster running the V19 Kubernetes agent: health and drift
 *                               per object against what V19 approved. Any member.
 * POST /api/control/kubernetes  (same origin; roles that may apply changes)
 *   forget_cluster { clusterId }  removes a cluster V19 no longer hears from; an agent still running adds it back.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { hasPermission } from "@/lib/axiom/agent/rbacEngine";
import type { OrgRole } from "@/lib/axiom/enums";
import { forgetCluster, readKubernetesLive } from "@/lib/kubeLive/kubeLiveStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), canApply: c.roles.some((role) => hasPermission(role as OrgRole, "actions:apply")) };
}

export async function GET() {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  try {
    return NextResponse.json({ ok: true, data: { canManage: ctx.canApply, ...(await readKubernetesLive(ctx.organizationId)) } }, { headers: noStore });
  } catch {
    return fail("kubernetes_live_unavailable", 503);
  }
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return fail("invalid_request_origin", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.canApply) return fail("forbidden", 403);
  const body = (await req.json().catch(() => null)) as { action?: unknown; clusterId?: unknown } | null;
  if (body?.action !== "forget_cluster" || typeof body.clusterId !== "string") return fail("invalid_request", 400);
  const removed = await forgetCluster(ctx.organizationId, body.clusterId, ctx.userId).catch(() => null);
  if (removed === null) return fail("kubernetes_live_unavailable", 503);
  if (!removed) return fail("cluster_not_found", 404);
  return NextResponse.json({ ok: true }, { headers: noStore });
}
