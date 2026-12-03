/**
 * POST /api/desktop/pipeline-runs/:runId/actions
 * Body: { repository, action: "rerun_failed" | "rerun" | "cancel" } or { repository, action: "rerun_job", jobId }
 * A workspace owner or admin on a paired desktop session re-runs or cancels a run. Every action is audited.
 */
import type { NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { fail, handleRunAction } from "@/lib/pipelineRuns/runMapHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest, context: { params: Promise<{ runId: string }> }) {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:trigger", requiredCapability: "deploy:execute", requireWorkspaceAdmin: true, allowApiKey: false, route: "POST /api/desktop/pipeline-runs/:runId/actions" });
  if (!session || session.credentialKind !== "desktop_session") return fail("desktop_session_required", 401);
  return handleRunAction({ organizationId: String(session.organizationId), userId: String(session.userId), runIdParam: (await context.params).runId, body: await request.json().catch(() => null) });
}
