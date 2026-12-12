/**
 * Cockpit Governance → Approvals → Handed to the Agent.
 *
 * GET   → { on, handoffs: HandoffView[], environments: [{ id, name, tier, freshTap }] }: every hand-off in the workspace (members see their own).
 * PATCH { on: boolean } (owners and admins)                       → switch approval hand-offs on or off for the workspace.
 * PATCH { environmentId, freshTap: boolean } (owners and admins)  → require a live decision for every approval there (no hand-offs).
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { handoffsSwitchedOn, listHandoffs, setFreshTap, setHandoffsSwitch } from "@/lib/approvalHandoff/handoffServer";
import { FRESH_TAP_TAG } from "@/lib/approvalHandoff/handoffKernel";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const isAdmin = (roles: readonly string[]) => roles.includes("owner") || roles.includes("admin");

export async function GET(): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  const organizationId = String(c.organizationId);
  try {
    const admin = isAdmin(c.roles);
    const [on, handoffs, envs] = await Promise.all([
      handoffsSwitchedOn(organizationId),
      listHandoffs(organizationId, admin ? { sinceDays: 30 } : { grantedBy: String(c.userId), sinceDays: 30 }),
      prisma.environment.findMany({ where: { organizationId }, orderBy: [{ displayOrder: "asc" }, { slug: "asc" }], take: 100, select: { id: true, name: true, tier: true, tags: true } }),
    ]);
    return NextResponse.json({ ok: true, data: { on, isAdmin: admin, handoffs, environments: envs.map((e) => ({ id: e.id, name: e.name, tier: e.tier, freshTap: e.tags.includes(FRESH_TAP_TAG) })) } }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "approval_handoffs_unavailable" }, { status: 503 });
  }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  if (!isAdmin(c.roles)) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403 });
  const body = await request.json().catch(() => null) as { on?: unknown; environmentId?: unknown; freshTap?: unknown } | null;
  const ctx = { organizationId: String(c.organizationId), userId: String(c.userId) };
  try {
    if (typeof body?.environmentId === "string" && typeof body.freshTap === "boolean") {
      const r = await setFreshTap(ctx, body.environmentId, body.freshTap);
      return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ ok: false, error: r.error }, { status: 404 });
    }
    if (typeof body?.on === "boolean") { await setHandoffsSwitch(ctx, body.on); return NextResponse.json({ ok: true }); }
    return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  } catch {
    return NextResponse.json({ ok: false, error: "approval_handoffs_unavailable" }, { status: 503 });
  }
}
