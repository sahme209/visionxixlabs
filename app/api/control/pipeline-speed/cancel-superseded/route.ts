/**
 * POST /api/control/pipeline-speed/cancel-superseded — body { repository }.
 * Cancels runs a newer run of the same workflow and branch already replaced. Owners and admins only;
 * each cancelled run is audited. A default-branch run already in progress is never cancelled.
 */
import type { NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { fail, handleCancelSuperseded } from "@/lib/pipelineRuns/runMapHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.sessionUserId) return fail("sign_in_required", 401);
  const organizationId = String(c.organizationId);
  const userId = String(c.sessionUserId);
  if (!await authorizedForOrganization(userId, organizationId, true)) return fail("workspace_admin_required", 403);
  return handleCancelSuperseded({ organizationId, userId, body: await request.json().catch(() => null) });
}
