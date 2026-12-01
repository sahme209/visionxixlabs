/**
 * GET /api/v1/deployments/{id} — a deployment's current status, so a pipeline can wait for it.
 * Reads the GitHub workflow run first and records its outcome, so the answer is never stale.
 * Response: { ok, data: { id, status, conclusion, rollbackStatus, sourceCommitSha, workflowUrl, ... } }
 * Terminal when status is "completed" (conclusion "success" | "failure" | "cancelled" | ...).
 * Auth: Bearer API key with `deploy:request`.
 */
import { NextResponse, type NextRequest } from "next/server";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { hasExplicitDeployScope } from "@/lib/desktop/apiKeyDeployAuthority";
import { observeDeploymentExecution } from "@/lib/releaseops/observeDeploymentExecution";
import { serializeDeploymentExecution } from "@/lib/releaseops/deploymentExecutionResponder";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:request", "GET /api/v1/deployments/{id}");
  if (auth instanceof NextResponse) return auth;
  if (!hasExplicitDeployScope(auth.scopes)) return NextResponse.json({ ok: false, error: "insufficient_scope", requiredScope: "deploy:request" }, { status: 403, headers: noStore });
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return NextResponse.json({ ok: false, error: "deployment_execution_not_found" }, { status: 404, headers: noStore });
  const result = await observeDeploymentExecution({ organizationId: auth.organizationId, id, actorUserId: null }).catch(() => null);
  if (!result) return NextResponse.json({ ok: false, error: "deployments_unavailable" }, { status: 503, headers: noStore });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status, headers: noStore });
  return NextResponse.json({ ok: true, data: serializeDeploymentExecution(result.execution as Parameters<typeof serializeDeploymentExecution>[0]) }, { headers: noStore });
}
