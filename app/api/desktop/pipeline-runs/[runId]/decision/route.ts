/**
 * POST /api/desktop/pipeline-runs/:runId/decision
 * Body: { repository, gate: { kind: "v19_approval", requestId } | { kind: "github_environment", environment }, decision: "approve" | "reject", note? }
 * A workspace owner or admin on a paired desktop session approves or rejects a gated stage.
 * Same separation-of-duties rules as the Agent gateway; every decision is audited.
 */
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { fail, handleGateDecision } from "@/lib/pipelineRuns/runMapHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest, context: { params: Promise<{ runId: string }> }) {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:trigger", requiredCapability: "agent:approve", requireWorkspaceAdmin: true, allowApiKey: false, route: "POST /api/desktop/pipeline-runs/:runId/decision" });
  if (!session || session.credentialKind !== "desktop_session") return fail("desktop_session_required", 401);
  const user = await prisma.user.findUnique({ where: { id: String(session.userId) }, select: { email: true } }).catch(() => null);
  return handleGateDecision({ organizationId: String(session.organizationId), userId: String(session.userId), userEmail: user?.email ?? null, runIdParam: (await context.params).runId, body: await request.json().catch(() => null) });
}
