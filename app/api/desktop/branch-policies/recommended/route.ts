/**
 * POST /api/desktop/branch-policies/recommended
 * Body (optional): { repositoryId?, environmentId? }
 *
 * Adds the recommended Production deploy rule (default branch, merged PR, passing tests, promoted
 * from Staging) wherever a GitHub repository and a production environment have no rule yet. Used by
 * Home → Get set up and by the one-click fix when Production refuses for a missing rule. Owners and
 * admins (policy:manage); every rule is created and audited through lib/releaseops/branchPolicyHttp.ts.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { applyRecommendedProductionRules } from "@/lib/releaseops/branchPolicyHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "POST /api/desktop/branch-policies/recommended",
    allowApiKey: false,
    requiredCapability: "policy:manage",
  });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { repositoryId?: unknown; environmentId?: unknown } | null;
  const only = {
    ...(typeof body?.repositoryId === "string" ? { repositoryId: body.repositoryId } : {}),
    ...(typeof body?.environmentId === "string" ? { environmentId: body.environmentId } : {}),
  };
  const r = await applyRecommendedProductionRules({ organizationId: String(session.organizationId), userId: String(session.userId), isAdmin: true }, "desktop", only);
  return NextResponse.json(r.body, { status: r.status });
}
