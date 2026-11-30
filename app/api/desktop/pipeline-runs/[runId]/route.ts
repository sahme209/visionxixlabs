/**
 * GET /api/desktop/pipeline-runs/:runId?repository=owner/repo
 * One run as a laid-out stage map: jobs, durations, artifacts and gates (read-only).
 */
import type { NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { fail, handleRunGraph } from "@/lib/pipelineRuns/runMapHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest, context: { params: Promise<{ runId: string }> }) {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", requiredCapability: "github:read", route: "GET /api/desktop/pipeline-runs/:runId" });
  if (!session) return fail("desktop_session_required", 401);
  return handleRunGraph(String(session.organizationId), request.nextUrl.searchParams.get("repository"), (await context.params).runId);
}
