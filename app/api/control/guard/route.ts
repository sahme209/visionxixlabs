/**
 * GET  /api/control/guard   Every production environment with its production guard state and rules, what the next
 *                            change would do to deploys now (`preview`: switching on, or waiting for On-call gaps), plus how the
 *                            guard's On-call pages in the last 30 days were handled (`pages`), and who critical and
 *                            high pages would reach over the next 14 days (`coverage`, null when unreadable). Any member.
 * POST /api/control/guard   (same origin; owners and admins)
 *   { environmentId, on: true, soakMinutes?, coverageHold? }   switch the guard on (soak 10 to 1440 minutes, default 30);
 *                            coverageHold true also holds deploys while a critical or high page would reach nobody in
 *                            the next 24 hours (off by default; turning it off is audited guard.coverage_hold_off, a security alert)
 *   { environmentId, on: false }                switch it off (audited guard.switched_off, a security alert)
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { guardOverview, setGuard } from "@/lib/guard/guardServer";
import { guardPageNoise } from "@/lib/guard/guardPagesServer";
import { pageNoiseLine } from "@/lib/guard/guardPages";
import { readCoverage } from "@/lib/onCall/onCallHttp";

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
    const [environments, noise, coverage] = await Promise.all([guardOverview(ctx.organizationId, new Date(), { preview: true }), guardPageNoise(ctx.organizationId), readCoverage(ctx.organizationId)]);
    // How the guard's pages were handled: null when unreadable, so the panel says so instead of "no pages".
    return NextResponse.json({ ok: true, data: { canManage: ctx.canManage, environments, pages: noise ? { ...noise, line: pageNoiseLine(noise, 30) } : null, coverage: coverage ? { line: coverage.line, clear: coverage.clear } : null } }, { headers: noStore });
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
    const r = await setGuard(ctx, body.environmentId, { on: body.on, soakMinutes: body.soakMinutes, coverageHold: body.coverageHold });
    return r.ok ? NextResponse.json({ ok: true }, { headers: noStore }) : fail(r.error, r.error === "not_found" ? 404 : 400);
  } catch {
    return fail("guard_unavailable", 503);
  }
}
