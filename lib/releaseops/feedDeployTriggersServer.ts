import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { deployThroughApiKey } from "@/lib/releaseops/apiKeyTriggerDeploy";
import { readImageFeed } from "@/lib/releaseops/imageFeedsRead";
import type { ImageFeedConfig, ImageFeedKind } from "@/lib/releaseops/imageFeeds";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { resolveGitReference } from "@/lib/connectors/github/githubWriteClient";
import { runFeedTriggers, type FeedRunDeps } from "@/lib/releaseops/feedDeployTriggers";

/** Production wiring for feed triggers: Prisma, the image feed reader, GitHub and the governed deploy path. */
export const feedTriggerDeps: FeedRunDeps = {
  async dueTriggers(limit) {
    return prisma.feedDeployTrigger.findMany({
      orderBy: [{ lastCheckedAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }],
      take: limit,
      select: { id: true, organizationId: true, feedId: true, tagPattern: true, repositoryFullName: true, environmentId: true, apiKeyId: true, lastDigest: true },
    });
  },
  async readFeed(organizationId, feedId) {
    const feed = await prisma.imageFeed.findFirst({ where: { id: feedId, organizationId }, select: { id: true, name: true, kind: true, config: true } });
    if (!feed) return null;
    const read = await readImageFeed({ kind: feed.kind as ImageFeedKind, config: feed.config as unknown as ImageFeedConfig, workspaceId: organizationId, feedName: feed.name, now: new Date() }).catch(() => ({ ok: false as const, error: "registry_failed" }));
    try {
      await prisma.imageFeed.updateMany({ where: { id: feed.id, organizationId }, data: { lastReadAt: new Date(), lastError: read.ok ? null : read.error } });
    } catch { /* best-effort */ }
    return read.ok ? read.versions : null;
  },
  async builtFrom(organizationId, digest) {
    const row = await prisma.deploymentCheckResult.findFirst({ where: { organizationId, artifactDigest: digest, releaseRef: { not: null } }, orderBy: { reportedAt: "asc" }, select: { releaseRef: true } });
    return row?.releaseRef ?? null;
  },
  async gitTagCommit(organizationId, repositoryFullName, candidates) {
    const repo = parseRepositoryFullName(repositoryFullName);
    if (!repo) return null;
    const token = await resolveTenantScopedToken(organizationId, repo).catch(() => null);
    if (!token || !token.ok) return "unavailable";
    for (const tag of candidates) {
      const ref = await resolveGitReference({ owner: repo.owner, repo: repo.repo, ref: tag, kind: "tag", installationToken: token.token, signal: AbortSignal.timeout(15_000) }).catch(() => null);
      if (!ref) return "unavailable";
      if (ref.ok) return { tag, commitSha: ref.data.commitSha };
      if (!ref.error.startsWith("tag_ref_not_found")) return "unavailable";
    }
    return null;
  },
  deploy(trigger, gitTag, idempotencyKey) {
    return deployThroughApiKey(trigger, { ref: gitTag, kind: "tag" }, idempotencyKey);
  },
  async record(trigger, result, at) {
    await prisma.feedDeployTrigger.updateMany({
      where: { id: trigger.id, organizationId: trigger.organizationId },
      data: {
        lastCheckedAt: at,
        lastOutcome: result.outcome,
        ...(result.digest ? { lastDigest: result.digest } : {}),
        ...(result.tag ? { lastTag: result.tag } : {}),
        ...(result.attempted ? { lastFiredAt: at } : {}),
      },
    });
    if (!result.attempted) return;
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: trigger.organizationId,
      kind: "release.feed_trigger_fired",
      subjectKind: "environment",
      subjectId: trigger.environmentId,
      outcome: result.outcome === "dispatched" ? "ok" : "rejected",
      summary: `Feed trigger: new image ${result.tag ?? ""} (${(result.digest ?? "").slice(0, 19)}) built from ${(result.commitSha ?? "").slice(0, 12)}: ${result.outcome === "dispatched" ? "deployment started" : `refused (${result.outcome})`}`,
      actorUserId: null,
      detailJson: { triggerId: trigger.id, feedId: trigger.feedId, apiKeyId: trigger.apiKeyId, digest: result.digest, tag: result.tag, commitSha: result.commitSha, outcome: result.outcome, ...(result.executionId ? { executionId: result.executionId } : {}) },
    });
  },
  now: () => new Date(),
};

export function runFeedTriggersNow(): Promise<{ checked: number; attempted: number }> {
  return runFeedTriggers(feedTriggerDeps);
}
