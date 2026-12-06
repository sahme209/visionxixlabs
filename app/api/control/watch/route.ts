/**
 * GET  /api/control/watch   V19 Watch for the workspace: services with their release verdict, checks, per-release
 *                           history, actions taken on failing releases and status pages. Any member.
 * POST /api/control/watch   (same origin; roles that may apply changes)
 *   save_service       { id?, name, environmentId, repositoryFullName, hostingAppId?, rollbackMode, windowMinutes }
 *                      rollbackMode "rollback" also needs deploy rights now; it then acts as you, checked again each time.
 *   delete_service     { id }
 *   save_check         { serviceId, id?, name, url, method, expectStatusMin, expectStatusMax, mustContain?, timeoutMs, intervalMinutes, enabled? }
 *   delete_check       { serviceId, id }
 *   save_status_page   { id?, slug, title, serviceIds, published }
 *   delete_status_page { id }
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { hasPermission } from "@/lib/axiom/agent/rbacEngine";
import type { OrgRole } from "@/lib/axiom/enums";
import { resolveCockpitDeployActor } from "@/lib/hosting/cockpitDeployAuthority";
import { deleteCheck, deleteService, deleteStatusPage, saveCheck, saveService, saveStatusPage, watchOverview } from "@/lib/watch/watchStore";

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
    return NextResponse.json({ ok: true, data: { canManage: ctx.canApply, ...(await watchOverview(ctx.organizationId)) } }, { headers: noStore });
  } catch {
    return fail("watch_unavailable", 503);
  }
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return fail("invalid_request_origin", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.canApply) return fail("forbidden_role", 403);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return fail("invalid_payload", 400);
  const done = (r: { ok: true } & Record<string, unknown> | { ok: false; error: string }) => r.ok ? NextResponse.json(r, { headers: noStore }) : fail(r.error, r.error === "not_found" || r.error.endsWith("_not_found") ? 404 : r.error === "slug_taken" || r.error === "too_many" ? 409 : r.error === "rollback_owner_required" ? 403 : 400);
  try {
    switch (body.action) {
      case "save_service": {
        const canDeploy = body.rollbackMode === "rollback" ? (await resolveCockpitDeployActor(ctx.organizationId, ctx.userId)).ok : false;
        return done(await saveService({ ...ctx, canDeploy }, str(body.id) || null, body));
      }
      case "delete_service": return (await deleteService(ctx, str(body.id))) ? NextResponse.json({ ok: true }, { headers: noStore }) : fail("not_found", 404);
      case "save_check": return done(await saveCheck(ctx, str(body.serviceId), str(body.id) || null, body));
      case "delete_check": return (await deleteCheck(ctx, str(body.serviceId), str(body.id))) ? NextResponse.json({ ok: true }, { headers: noStore }) : fail("not_found", 404);
      case "save_status_page": return done(await saveStatusPage(ctx, str(body.id) || null, body));
      case "delete_status_page": return (await deleteStatusPage(ctx, str(body.id))) ? NextResponse.json({ ok: true }, { headers: noStore }) : fail("not_found", 404);
      default: return fail("invalid_payload", 400);
    }
  } catch {
    return fail("watch_unavailable", 503);
  }
}
