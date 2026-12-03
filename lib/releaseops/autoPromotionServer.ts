import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { deployThroughApiKey } from "@/lib/releaseops/apiKeyTriggerDeploy";
import { observeDeploymentExecution } from "@/lib/releaseops/observeDeploymentExecution";
import { PROMOTION_WINDOW_MS, runAutoPromotions, type PromotionRunDeps, type SourceExecution } from "@/lib/releaseops/autoPromotion";

const EXECUTION_FIELDS = { id: true, status: true, conclusion: true, sourceRef: true, sourceKind: true, sourceCommitSha: true, completedAt: true, createdAt: true } as const;

/** Production wiring for automatic promotion: Prisma, the deployment observer and the governed deploy path. */
export const autoPromotionDeps: PromotionRunDeps = {
  async dueRules(limit) {
    return prisma.autoPromotionRule.findMany({
      orderBy: [{ lastCheckedAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }],
      take: limit,
      select: { id: true, organizationId: true, repositoryFullName: true, fromEnvironmentId: true, toEnvironmentId: true, soakMinutes: true, apiKeyId: true, createdAt: true, lastSourceExecutionId: true },
    });
  },
  async latestExecution(rule): Promise<SourceExecution | null> {
    const where = { organizationId: rule.organizationId, environmentId: rule.fromEnvironmentId, repositoryFullName: { equals: rule.repositoryFullName, mode: "insensitive" as const } };
    let row = await prisma.deploymentExecution.findFirst({ where, orderBy: { createdAt: "desc" }, select: EXECUTION_FIELDS });
    // A recent run nobody has opened yet: read its outcome from GitHub first.
    if (row && row.status !== "completed" && Date.now() - row.createdAt.getTime() < PROMOTION_WINDOW_MS) {
      await observeDeploymentExecution({ organizationId: rule.organizationId, id: row.id, actorUserId: null }).catch(() => null);
      row = await prisma.deploymentExecution.findFirst({ where: { id: row.id, organizationId: rule.organizationId }, select: EXECUTION_FIELDS });
    }
    return row;
  },
  deploy(rule, source, idempotencyKey) {
    return deployThroughApiKey(
      { organizationId: rule.organizationId, apiKeyId: rule.apiKeyId, repositoryFullName: rule.repositoryFullName, environmentId: rule.toEnvironmentId },
      { ref: source.sourceRef, kind: source.sourceKind, promotedFromExecutionId: source.id },
      idempotencyKey,
    );
  },
  async record(rule, result, at) {
    await prisma.autoPromotionRule.updateMany({
      where: { id: rule.id, organizationId: rule.organizationId },
      data: {
        lastCheckedAt: at,
        lastOutcome: result.outcome,
        ...(result.sourceExecutionId ? { lastSourceExecutionId: result.sourceExecutionId } : {}),
        ...(result.commitSha ? { lastCommitSha: result.commitSha } : {}),
        ...(result.attempted ? { lastFiredAt: at } : {}),
      },
    });
    if (!result.attempted) return;
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: rule.organizationId,
      kind: "release.auto_promotion_fired",
      subjectKind: "environment",
      subjectId: rule.toEnvironmentId,
      outcome: result.outcome === "dispatched" ? "ok" : "rejected",
      summary: `Automatic promotion of ${rule.repositoryFullName} commit ${(result.commitSha ?? "").slice(0, 12)}: ${result.outcome === "dispatched" ? "deployment started" : `refused (${result.outcome})`}`,
      actorUserId: null,
      detailJson: { ruleId: rule.id, apiKeyId: rule.apiKeyId, fromEnvironmentId: rule.fromEnvironmentId, toEnvironmentId: rule.toEnvironmentId, sourceExecutionId: result.sourceExecutionId, commitSha: result.commitSha, outcome: result.outcome, ...(result.executionId ? { executionId: result.executionId } : {}) },
    });
  },
  now: () => new Date(),
};

export function runAutoPromotionsNow(): Promise<{ checked: number; attempted: number }> {
  return runAutoPromotions(autoPromotionDeps);
}
