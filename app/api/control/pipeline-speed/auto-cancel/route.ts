/**
 * POST /api/control/pipeline-speed/auto-cancel — body { repository, enabled }.
 * Switches automatic cancel of replaced runs on or off for one repository. Owners and admins only;
 * audited. While on, each newer run GitHub reports cancels the older ones it replaces, as this person.
 */
import type { NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { fail, handleAutoCancelSetting } from "@/lib/pipelineRuns/runMapHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.sessionUserId) return fail("sign_in_required", 401);
  const organizationId = String(c.organizationId);
  const userId = String(c.sessionUserId);
  if (!await authorizedForOrganization(userId, organizationId, true)) return fail("workspace_admin_required", 403);
  return handleAutoCancelSetting({ organizationId, userId, body: await request.json().catch(() => null) });
}
