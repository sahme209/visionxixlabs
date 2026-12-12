/**
 * POST /api/v1/deployments/{id}/retry — Re-run the failed jobs of a failed deployment, same commit and inputs, within 24 hours. Re-checks the change window, freeze and archived tenant first.
 * Auth: Bearer API key with `deploy:request`; acts as the key's owner, who must still be able to deploy.
 * Optional Idempotency-Key header: a timed-out call sent again gets the first answer back instead of
 * a refusal because the run is already going again.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore } from "@/lib/changes/apiAuth";
import { createApiKeyGithubWriteGuard, hasExplicitDeployScope, resolveApiKeyDeployActor } from "@/lib/desktop/apiKeyDeployAuthority";
import { idempotentRequest } from "@/lib/security/idempotentRequest";
import { controlDeploymentRun } from "@/lib/releaseops/deploymentRunControl";
import type { GovernanceEnrollmentMetadataRepo } from "@/lib/governance/intelligence/enrollmentMetadata";
import type { InstallationRepo } from "@/lib/connectors/github/resolveTenantScopedToken";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:request", "POST /api/v1/deployments/{id}/retry");
  if (auth instanceof NextResponse) return auth;
  if (!hasExplicitDeployScope(auth.scopes)) return NextResponse.json({ ok: false, error: "insufficient_scope", requiredScope: "deploy:request" }, { status: 403, headers: noStore });
  const actor = await resolveApiKeyDeployActor(auth.organizationId, auth.apiKeyId);
  if (!actor.ok) return NextResponse.json({ ok: false, error: actor.error }, { status: actor.status, headers: noStore });
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return NextResponse.json({ ok: false, error: "deployment_execution_not_found" }, { status: 404, headers: noStore });
  return idempotentRequest(req, { organizationId: auth.organizationId, routePath: "POST /api/v1/deployments/{id}/retry", body: { id }, headers: noStore, keepSuccessOnly: true }, async () => {
    const response = await controlDeploymentRun({
      action: "retry", executionId: id, actor: actor.actor,
      writeGuard: () => createApiKeyGithubWriteGuard(req, { organizationId: auth.organizationId, apiKeyId: auth.apiKeyId, userId: actor.actor.userId }, prisma as unknown as GovernanceEnrollmentMetadataRepo & InstallationRepo, "deployment_dispatch"),
    });
    const body = (await response.json().catch(() => ({ ok: false, error: "deployments_unavailable" }))) as Record<string, unknown>;
    return { status: response.status, body };
  });
}
