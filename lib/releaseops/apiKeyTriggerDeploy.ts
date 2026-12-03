import "server-only";

import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { runGovernedDeploy } from "@/lib/releaseops/governedDeploy";
import { createApiKeyGithubWriteGuard, hasExplicitDeployScope, resolveApiKeyDeployActor } from "@/lib/desktop/apiKeyDeployAuthority";
import type { GovernanceEnrollmentMetadataRepo } from "@/lib/governance/intelligence/enrollmentMetadata";
import type { InstallationRepo } from "@/lib/connectors/github/resolveTenantScopedToken";

/**
 * Start a governed deploy for an automatic trigger (Git, feed or promotion), through one API key as that key's
 * owner. Sends exactly the fields a person could send, never the emergency-bypass ones, so every gate
 * applies. Returns "dispatched" or the refusal code.
 */
export async function deployThroughApiKey(
  target: { organizationId: string; apiKeyId: string; repositoryFullName: string; environmentId: string },
  source: { ref: string; kind: "branch" | "tag"; promotedFromExecutionId?: string },
  idempotencyKey: string,
): Promise<{ outcome: string; executionId?: string; commitSha?: string }> {
  // The key itself must still be usable; the write guard re-checks this before every GitHub write too.
  const key = await prisma.apiKey.findFirst({ where: { id: target.apiKeyId, organizationId: target.organizationId }, select: { revokedAt: true, expiresAt: true, scopes: true } });
  const scopes = Array.isArray(key?.scopes) ? (key!.scopes as unknown[]).filter((s): s is string => typeof s === "string") : [];
  if (!key || key.revokedAt !== null || (key.expiresAt && key.expiresAt.getTime() <= Date.now()) || !hasExplicitDeployScope(scopes)) return { outcome: "api_key_unusable" };
  const actor = await resolveApiKeyDeployActor(target.organizationId, target.apiKeyId);
  if (!actor.ok) return { outcome: actor.error };
  const inner = new Request("https://v19.internal/api/v1/deployments", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    signal: AbortSignal.timeout(55_000),
    body: JSON.stringify({ repositoryFullName: target.repositoryFullName, environmentId: target.environmentId, sourceRef: source.ref, sourceKind: source.kind, ...(source.promotedFromExecutionId ? { promotedFromExecutionId: source.promotedFromExecutionId } : {}) }),
  }) as unknown as NextRequest;
  const response = await runGovernedDeploy(inner, actor.actor, (profile) => createApiKeyGithubWriteGuard(inner, { organizationId: target.organizationId, apiKeyId: target.apiKeyId, userId: actor.actor.userId }, prisma as unknown as GovernanceEnrollmentMetadataRepo & InstallationRepo, profile));
  const body = await response.json().catch(() => null) as { ok?: boolean; error?: string; data?: { execution?: { id?: string; sourceCommitSha?: string | null } } } | null;
  if (body?.ok) return { outcome: "dispatched", executionId: body.data?.execution?.id, commitSha: body.data?.execution?.sourceCommitSha ?? undefined };
  return { outcome: typeof body?.error === "string" && /^[a-z_]{1,60}$/.test(body.error) ? body.error : "deploy_failed" };
}
