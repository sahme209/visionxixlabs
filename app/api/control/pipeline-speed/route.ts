/** GET /api/control/pipeline-speed?repository=owner/repo — measured CI speed for one repository (workspace members, read-only). */
import type { NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { fail, handlePipelineSpeed } from "@/lib/pipelineRuns/runMapHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.roles.length) return fail("workspace_membership_required", 403);
  return handlePipelineSpeed(String(c.organizationId), request.nextUrl.searchParams.get("repository"), request.nextUrl.searchParams.get("preferred"));
}
