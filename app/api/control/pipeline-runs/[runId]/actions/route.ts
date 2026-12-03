/**
 * POST /api/control/pipeline-runs/:runId/actions — re-run failed jobs, re-run all, re-run one job, or cancel a run from the cockpit.
 * Owners and admins only; every action is audited.
 */
import type { NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { fail, handleRunAction } from "@/lib/pipelineRuns/runMapHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest, context: { params: Promise<{ runId: string }> }) {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.sessionUserId) return fail("sign_in_required", 401);
  const organizationId = String(c.organizationId);
  const userId = String(c.sessionUserId);
  if (!await authorizedForOrganization(userId, organizationId, true)) return fail("workspace_admin_required", 403);
  return handleRunAction({ organizationId, userId, runIdParam: (await context.params).runId, body: await request.json().catch(() => null) });
}
