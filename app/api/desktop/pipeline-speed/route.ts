/** GET /api/desktop/pipeline-speed?repository=owner/repo — measured CI speed for one repository (read-only). */
import type { NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { fail, handlePipelineSpeed } from "@/lib/pipelineRuns/runMapHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", requiredCapability: "github:read", route: "GET /api/desktop/pipeline-speed" });
  if (!session) return fail("desktop_session_required", 401);
  return handlePipelineSpeed(String(session.organizationId), request.nextUrl.searchParams.get("repository"), request.nextUrl.searchParams.get("preferred"));
}
