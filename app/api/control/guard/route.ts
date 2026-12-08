/**
 * GET  /api/control/guard   Every production environment with its production guard state and rules. Any member.
 * POST /api/control/guard   (same origin; owners and admins)
 *   { environmentId, on: true, soakMinutes? }   switch the guard on (soak 10 to 1440 minutes, default 30)
 *   { environmentId, on: false }                switch it off (audited guard.switched_off, a security alert)
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { guardOverview, setGuard } from "@/lib/guard/guardServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), canManage: c.roles.includes("owner") || c.roles.includes("admin") };
}

export async function GET() {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  try {
    return NextResponse.json({ ok: true, data: { canManage: ctx.canManage, environments: await guardOverview(ctx.organizationId) } }, { headers: noStore });
  } catch {
    return fail("guard_unavailable", 503);
  }
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return fail("invalid_request_origin", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.canManage) return fail("forbidden_role", 403);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.environmentId !== "string" || typeof body.on !== "boolean") return fail("invalid_payload", 400);
  try {
    const r = await setGuard(ctx, body.environmentId, { on: body.on, soakMinutes: body.soakMinutes });
    return r.ok ? NextResponse.json({ ok: true }, { headers: noStore }) : fail(r.error, r.error === "not_found" ? 404 : 400);
  } catch {
    return fail("guard_unavailable", 503);
  }
}
