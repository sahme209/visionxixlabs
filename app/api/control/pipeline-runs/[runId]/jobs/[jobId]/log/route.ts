/** GET /api/control/pipeline-runs/:runId/jobs/:jobId/log?repository=owner/repo — the end of one job's log (workspace members, read-only). */
import type { NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { fail, handleJobLog } from "@/lib/pipelineRuns/runMapHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest, context: { params: Promise<{ runId: string; jobId: string }> }) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.roles.length) return fail("workspace_membership_required", 403);
  const { runId, jobId } = await context.params;
  return handleJobLog(String(c.organizationId), request.nextUrl.searchParams.get("repository"), runId, jobId, request.nextUrl.searchParams.get("step"));
}
