/**
 * POST /api/desktop/environments/deployments/{id}/retry — Re-run the failed jobs of a failed deployment, same commit and inputs, within 24 hours. Re-checks the change window, freeze and archived tenant first.
 * Needs the deploy:execute capability; uses the same current-authority guard as a deploy.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { createCurrentGithubWriteGuard } from "@/lib/desktop/currentGithubWriteAuthority";
import { controlDeploymentRun } from "@/lib/releaseops/deploymentRunControl";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/environments/deployments/:id/retry", allowApiKey: false, requiredCapability: "deploy:execute" });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const { id } = await params;
  return controlDeploymentRun({
    action: "retry", executionId: id,
    actor: { organizationId: String(session.organizationId), userId: String(session.userId), capabilities: session.capabilities, via: "desktop_session" },
    writeGuard: () => createCurrentGithubWriteGuard(request, session, prisma, "deployment_dispatch"),
  });
}
