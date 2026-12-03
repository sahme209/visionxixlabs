/**
 * POST /api/desktop/environments/deploy
 * Body: { repositoryFullName, environmentId, sourceRef?, sourceKind?, pullRequestNumber?, promotedFromExecutionId?,
 *         emergencyBypass?, bypassReason?, stabilityReason?, changeTicket? }
 * Header: Idempotency-Key. Every gate lives in lib/releaseops/governedDeploy.ts.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { createCurrentGithubWriteGuard } from "@/lib/desktop/currentGithubWriteAuthority";
import { runGovernedDeploy } from "@/lib/releaseops/governedDeploy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "POST /api/desktop/environments/deploy",
    allowApiKey: false,
    requiredCapability: "deploy:execute",
  });
  if (!session) {
    const signedIn = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/environments/deploy", allowApiKey: false, recordHeartbeat: false });
    if (signedIn) return NextResponse.json({ ok: false, error: "deploy_permission_required" }, { status: 403 });
    return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  }
  return runGovernedDeploy(
    request,
    { organizationId: String(session.organizationId), userId: String(session.userId), capabilities: session.capabilities, via: "desktop_session" },
    (profile) => createCurrentGithubWriteGuard(request, session, prisma, profile),
  );
}
