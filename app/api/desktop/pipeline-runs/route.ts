/**
 * GET /api/desktop/pipeline-runs?repository=owner/repo
 * The workspace's GitHub repositories and recent workflow runs for one of them (read-only).
 */
import type { NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { fail, handleRunList } from "@/lib/pipelineRuns/runMapHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", requiredCapability: "github:read", route: "GET /api/desktop/pipeline-runs" });
  if (!session) return fail("desktop_session_required", 401);
  return handleRunList(String(session.organizationId), request.nextUrl.searchParams.get("repository"), request.nextUrl.searchParams.get("preferred"));
}
