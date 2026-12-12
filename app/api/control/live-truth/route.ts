/**
 * GET  /api/control/live-truth   Live truth for every V19 Watch service: claimed vs serving commit. Any member.
 * POST /api/control/live-truth   (same origin; roles that may apply changes)
 *   save_source    { serviceId, versionUrl, headerName? }  the HTTPS address that names the commit being served
 *   remove_source  { serviceId }
 *   check          { serviceId }                           read it now (at most once a minute)
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { hasPermission } from "@/lib/axiom/agent/rbacEngine";
import type { OrgRole } from "@/lib/axiom/enums";
import { checkNow, readLiveTruth, removeSource, saveSource } from "@/lib/watch/liveTruthStore";
import { readVersion } from "@/lib/watch/liveTruthProbe";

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
    return NextResponse.json({ ok: true, data: { canManage: ctx.canApply, services: await readLiveTruth(ctx.organizationId) } }, { headers: noStore });
  } catch {
    return fail("live_truth_unavailable", 503);
  }
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return fail("invalid_request_origin", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.canApply) return fail("forbidden_role", 403);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.serviceId !== "string") return fail("invalid_payload", 400);
  try {
    switch (body.action) {
      case "save_source": {
        const r = await saveSource(ctx, body.serviceId, body);
        return r.ok ? NextResponse.json({ ok: true }, { headers: noStore }) : fail(r.error, r.error === "not_found" ? 404 : 400);
      }
      case "remove_source":
        return (await removeSource(ctx, body.serviceId)) ? NextResponse.json({ ok: true }, { headers: noStore }) : fail("not_found", 404);
      case "check": {
        const r = await checkNow(ctx, body.serviceId, readVersion);
        return r.ok ? NextResponse.json({ ok: true, data: { truth: r.truth } }, { headers: noStore }) : fail(r.error, r.error === "not_found" ? 404 : 409);
      }
      default:
        return fail("invalid_payload", 400);
    }
  } catch {
    return fail("live_truth_unavailable", 503);
  }
}
