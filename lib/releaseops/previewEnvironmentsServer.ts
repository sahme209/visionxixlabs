import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { deployThroughApiKey } from "@/lib/releaseops/apiKeyTriggerDeploy";
import { withUnenrolledConfigurationMutation } from "@/lib/desktop/configurationMutationRefusal";
import {
  PREVIEW_CLOSED_TAG, PREVIEW_TAG, expirePreviews, handlePreviewDelivery, previewSlug,
  type PreviewDeps, type PreviewResult, type PreviewRow,
} from "@/lib/releaseops/previewEnvironments";

const ROW = { id: true, ruleId: true, organizationId: true, pullRequestNumber: true, environmentId: true, status: true, lastDeployedSha: true, expiresAt: true } as const;

async function closePreview(preview: PreviewRow, reason: "pr_closed" | "expired"): Promise<void> {
  const env = await prisma.environment.findFirst({ where: { id: preview.environmentId, organizationId: preview.organizationId }, select: { id: true, name: true, tags: true } });
  if (env && !env.tags.includes(PREVIEW_CLOSED_TAG)) {
    await prisma.environment.update({ where: { id: env.id }, data: { tags: [...env.tags, PREVIEW_CLOSED_TAG] } });
  }
  const changed = await prisma.previewEnvironment.updateMany({ where: { id: preview.id, organizationId: preview.organizationId, status: "open" }, data: { status: "closed", closedAt: new Date(), lastOutcome: reason } });
  if (changed.count === 0) return;
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: preview.organizationId,
    kind: "release.preview_environment_closed",
    subjectKind: "environment",
    subjectId: preview.environmentId,
    outcome: "ok",
    summary: `Closed preview ${env?.name ?? "environment"} for pull request #${preview.pullRequestNumber}: ${reason === "pr_closed" ? "the pull request closed" : "nothing deployed within its time to live"}. It takes no new deployments.`,
    actorUserId: null,
    detailJson: { previewId: preview.id, ruleId: preview.ruleId, pullRequestNumber: preview.pullRequestNumber, reason },
  }).catch(() => undefined);
}

/** Production wiring for preview environments. */
export const previewDeps: PreviewDeps = {
  async workspacesForInstallation(installationId) {
    const rows = await prisma.gitHubInstallation.findMany({ where: { githubInstallationId: installationId, status: "active", revokedAt: null, suspendedAt: null }, select: { organizationId: true }, take: 20 });
    return [...new Set(rows.map((r) => r.organizationId))];
  },
  rulesFor(organizationIds, repositoryFullName) {
    return prisma.previewEnvironmentRule.findMany({ where: { organizationId: { in: organizationIds }, repositoryFullName: { equals: repositoryFullName, mode: "insensitive" } }, take: 30, select: { id: true, organizationId: true, repositoryFullName: true, workflowFile: true, apiKeyId: true, requiredLabel: true, ttlHours: true, maxActive: true, createdByUserId: true } });
  },
  previewFor(ruleId, pullRequestNumber) {
    return prisma.previewEnvironment.findUnique({ where: { ruleId_pullRequestNumber: { ruleId, pullRequestNumber } }, select: ROW });
  },
  openCount(ruleId) {
    return prisma.previewEnvironment.count({ where: { ruleId, status: "open" } });
  },
  async ensureEnvironment(rule, facts, existing) {
    const repoName = rule.repositoryFullName.split("/")[1] ?? rule.repositoryFullName;
    try {
      // A configuration change in the rule creator's name: they must still be an owner or admin, and it
      // pauses while the workspace is enrolled in Governance.
      return await withUnenrolledConfigurationMutation(prisma, { organizationId: rule.organizationId, userId: rule.createdByUserId }, AbortSignal.timeout(15_000), async () => undefined, async (tx) => {
        const db = tx as unknown as typeof prisma;
        const slug = previewSlug(rule.repositoryFullName, facts.pullRequestNumber);
        const found = existing
          ? await db.environment.findFirst({ where: { id: existing.environmentId, organizationId: rule.organizationId }, select: { id: true, slug: true, tags: true } })
          : await db.environment.findUnique({ where: { organizationId_slug: { organizationId: rule.organizationId, slug } }, select: { id: true, slug: true, tags: true } });
        // Never take over an environment someone created by hand.
        if (found && !found.tags.includes(PREVIEW_TAG)) return { ok: false as const, reason: "slug_taken" };
        const env = found
          ? await db.environment.update({ where: { id: found.id }, data: { tags: found.tags.filter((t) => t !== PREVIEW_CLOSED_TAG) }, select: { id: true, slug: true } })
          : await db.environment.create({ data: { organizationId: rule.organizationId, slug, name: `PR #${facts.pullRequestNumber} · ${repoName}`.slice(0, 80), tier: "dev", displayOrder: 1000, tags: [PREVIEW_TAG, `preview:pr-${facts.pullRequestNumber}`] }, select: { id: true, slug: true } });
        const repositoryFullName = rule.repositoryFullName.toLowerCase();
        await db.workflowDeploymentTarget.upsert({
          where: { environmentId_repositoryFullName: { environmentId: env.id, repositoryFullName } },
          create: { organizationId: rule.organizationId, environmentId: env.id, repositoryFullName, workflowFile: rule.workflowFile },
          update: { workflowFile: rule.workflowFile },
        });
        return { ok: true as const, environmentId: env.id, slug: env.slug };
      });
    } catch {
      return { ok: false, reason: "environment_unavailable" };
    }
  },
  deploy(rule, environmentId, facts, idempotencyKey) {
    return deployThroughApiKey({ organizationId: rule.organizationId, apiKeyId: rule.apiKeyId, repositoryFullName: rule.repositoryFullName, environmentId }, { ref: facts.headRef, kind: "branch" }, idempotencyKey);
  },
  async recordDeploy(rule, facts, environmentId, result, expiresAt) {
    const dispatched = result.outcome === "dispatched";
    await prisma.previewEnvironment.upsert({
      where: { ruleId_pullRequestNumber: { ruleId: rule.id, pullRequestNumber: facts.pullRequestNumber } },
      create: { organizationId: rule.organizationId, ruleId: rule.id, repositoryFullName: rule.repositoryFullName, pullRequestNumber: facts.pullRequestNumber, environmentId, headRef: facts.headRef, status: "open", lastOutcome: result.outcome, lastDeployedSha: dispatched ? result.commitSha : null, lastExecutionId: result.executionId ?? null, expiresAt },
      update: { environmentId, headRef: facts.headRef, status: "open", closedAt: null, lastOutcome: result.outcome, ...(dispatched ? { lastDeployedSha: result.commitSha } : {}), ...(result.executionId ? { lastExecutionId: result.executionId } : {}), expiresAt },
    });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: rule.organizationId,
      kind: "release.preview_environment_deployed",
      subjectKind: "environment",
      subjectId: environmentId,
      outcome: dispatched ? "ok" : "rejected",
      summary: `Preview for ${rule.repositoryFullName} pull request #${facts.pullRequestNumber} (${facts.headRef} at ${result.commitSha.slice(0, 12)}): ${dispatched ? "deployment started" : `refused (${result.outcome})`}`,
      actorUserId: null,
      detailJson: { ruleId: rule.id, apiKeyId: rule.apiKeyId, pullRequestNumber: facts.pullRequestNumber, commitSha: result.commitSha, outcome: result.outcome, ...(result.executionId ? { executionId: result.executionId } : {}) },
    }).catch(() => undefined);
  },
  async recordSkip(_rule, existing, _facts, outcome) {
    if (existing) await prisma.previewEnvironment.updateMany({ where: { id: existing.id, organizationId: existing.organizationId }, data: { lastOutcome: outcome } });
  },
  close: closePreview,
  now: () => new Date(),
};

export function handlePreviewDeliveryNow(eventKind: string, payload: unknown): Promise<PreviewResult[]> {
  return handlePreviewDelivery(eventKind, payload, previewDeps);
}

export function runPreviewExpiryNow(): Promise<{ closed: number; failed: number }> {
  return expirePreviews({
    expiredOpen: (now) => prisma.previewEnvironment.findMany({ where: { status: "open", expiresAt: { lte: now } }, orderBy: { expiresAt: "asc" }, take: 200, select: ROW }),
    close: closePreview,
    now: () => new Date(),
  });
}

/** Close a removed rule's open previews, so none is left taking deployments with nothing to close it. */
export async function closeRulePreviews(organizationId: string, ruleId: string): Promise<number> {
  const rows = await prisma.previewEnvironment.findMany({ where: { organizationId, ruleId, status: "open" }, take: 100, select: ROW });
  let closed = 0;
  for (const row of rows) {
    try { await closePreview(row, "expired"); closed++; } catch { /* the hourly expiry closes it later */ }
  }
  return closed;
}
