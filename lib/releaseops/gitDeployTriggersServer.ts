import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { deployThroughApiKey } from "@/lib/releaseops/apiKeyTriggerDeploy";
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
  deploy(trigger, _facts, idempotencyKey) {
    return deployThroughApiKey(trigger, { ref: trigger.branch, kind: "branch" }, idempotencyKey);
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
