/**
 * POST /api/control/branch-policies/recommended
 * The cockpit's setup guide: adds the recommended Production deploy rule (default branch, merged PR,
 * passing tests, promoted from Staging) wherever a GitHub repository and a production environment
 * have no rule yet. Owners and admins; same rule checks and audit as a rule added by hand.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { applyRecommendedProductionRules } from "@/lib/releaseops/branchPolicyHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const isAdmin = c.roles.includes("owner") || c.roles.includes("admin");
  if (!isAdmin) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403, headers: noStore });
  const r = await applyRecommendedProductionRules({ organizationId: String(c.organizationId), userId: String(c.userId), isAdmin }, "cockpit");
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}
