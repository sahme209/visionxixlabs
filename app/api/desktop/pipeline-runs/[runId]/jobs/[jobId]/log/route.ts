/**
 * GET /api/desktop/pipeline-runs/:runId/jobs/:jobId/log?repository=owner/repo
 * The end of one job's log and its error lines, so a failure can be read without leaving V19.
 */
import type { NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { fail, handleJobLog } from "@/lib/pipelineRuns/runMapHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest, context: { params: Promise<{ runId: string; jobId: string }> }) {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", requiredCapability: "github:read", route: "GET /api/desktop/pipeline-runs/:runId/jobs/:jobId/log" });
  if (!session) return fail("desktop_session_required", 401);
  const { runId, jobId } = await context.params;
  return handleJobLog(String(session.organizationId), request.nextUrl.searchParams.get("repository"), runId, jobId, request.nextUrl.searchParams.get("step"));
}
