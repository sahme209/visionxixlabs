/** GET /api/control/pipeline-runs/:runId?repository=owner/repo — one run's stage map (workspace members, read-only). */
import type { NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { fail, handleRunGraph } from "@/lib/pipelineRuns/runMapHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest, context: { params: Promise<{ runId: string }> }) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.roles.length) return fail("workspace_membership_required", 403);
  return handleRunGraph(String(c.organizationId), request.nextUrl.searchParams.get("repository"), (await context.params).runId);
}
