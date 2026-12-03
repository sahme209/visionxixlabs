import "server-only";

import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { runGovernedDeploy } from "@/lib/releaseops/governedDeploy";
import { createApiKeyGithubWriteGuard, hasExplicitDeployScope, resolveApiKeyDeployActor } from "@/lib/desktop/apiKeyDeployAuthority";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import type { GovernanceEnrollmentMetadataRepo } from "@/lib/governance/intelligence/enrollmentMetadata";
import type { InstallationRepo } from "@/lib/connectors/github/resolveTenantScopedToken";
import { fireGitDeployTriggers, type FireDeps, type FiredTrigger } from "@/lib/releaseops/gitDeployTriggers";

/** Production wiring for Git triggers: Prisma for storage, the governed deploy path for the deploy itself. */
export const gitTriggerDeps: FireDeps = {
  async workspacesForInstallation(installationId) {
    const rows = await prisma.gitHubInstallation.findMany({ where: { githubInstallationId: installationId, status: "active", revokedAt: null, suspendedAt: null }, select: { organizationId: true }, take: 20 });
    return [...new Set(rows.map((r) => r.organizationId))];
  },
  async triggersFor(organizationIds, facts) {
    return prisma.pushDeployTrigger.findMany({
      where: { organizationId: { in: organizationIds }, repositoryFullName: { equals: facts.repositoryFullName, mode: "insensitive" }, branch: facts.branch, event: facts.event },
      orderBy: { createdAt: "asc" },
      take: 50,
      select: { id: true, organizationId: true, repositoryFullName: true, branch: true, environmentId: true, event: true, workflowName: true, apiKeyId: true },
    });
  },
  async deploy(trigger, _facts, idempotencyKey) {
    // The key itself must still be usable; the write guard re-checks this before every GitHub write too.
    const key = await prisma.apiKey.findFirst({ where: { id: trigger.apiKeyId, organizationId: trigger.organizationId }, select: { revokedAt: true, expiresAt: true, scopes: true } });
    const scopes = Array.isArray(key?.scopes) ? (key!.scopes as unknown[]).filter((s): s is string => typeof s === "string") : [];
    if (!key || key.revokedAt !== null || (key.expiresAt && key.expiresAt.getTime() <= Date.now()) || !hasExplicitDeployScope(scopes)) return { outcome: "api_key_unusable" };
    const actor = await resolveApiKeyDeployActor(trigger.organizationId, trigger.apiKeyId);
    if (!actor.ok) return { outcome: actor.error };
    const inner = new Request("https://v19.internal/api/v1/deployments", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
      signal: AbortSignal.timeout(55_000),
      // Exactly the fields a person could send: never the emergency-bypass ones.
      body: JSON.stringify({ repositoryFullName: trigger.repositoryFullName, environmentId: trigger.environmentId, sourceRef: trigger.branch, sourceKind: "branch" }),
    }) as unknown as NextRequest;
    const response = await runGovernedDeploy(inner, actor.actor, (profile) => createApiKeyGithubWriteGuard(inner, { organizationId: trigger.organizationId, apiKeyId: trigger.apiKeyId, userId: actor.actor.userId }, prisma as unknown as GovernanceEnrollmentMetadataRepo & InstallationRepo, profile));
    const body = await response.json().catch(() => null) as { ok?: boolean; error?: string; data?: { execution?: { id?: string; sourceCommitSha?: string | null } } } | null;
    if (body?.ok) return { outcome: "dispatched", executionId: body.data?.execution?.id, commitSha: body.data?.execution?.sourceCommitSha ?? undefined };
    return { outcome: typeof body?.error === "string" && /^[a-z_]{1,60}$/.test(body.error) ? body.error : "deploy_failed" };
  },
  async record(trigger, result) {
    await prisma.pushDeployTrigger.updateMany({ where: { id: trigger.id, organizationId: trigger.organizationId }, data: { lastFiredAt: result.at, lastOutcome: result.outcome, lastCommitSha: result.commitSha } });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: trigger.organizationId,
      kind: "release.git_trigger_fired",
      subjectKind: "environment",
      subjectId: trigger.environmentId,
      outcome: result.outcome === "dispatched" ? "ok" : "rejected",
      summary: `Git trigger on ${trigger.repositoryFullName}@${trigger.branch} (${trigger.event === "push" ? "push" : "workflow succeeded"}) for commit ${result.commitSha.slice(0, 12)}: ${result.outcome === "dispatched" ? "deployment started" : `refused (${result.outcome})`}`,
      actorUserId: null,
      detailJson: { triggerId: trigger.id, apiKeyId: trigger.apiKeyId, commitSha: result.commitSha, outcome: result.outcome, ...(result.executionId ? { executionId: result.executionId } : {}) },
    });
  },
  now: () => new Date(),
};

export function fireGitDeployTriggersForDelivery(eventKind: string, payload: unknown): Promise<FiredTrigger[]> {
  return fireGitDeployTriggers(eventKind, payload, gitTriggerDeps);
}
