import "server-only";

import { prisma } from "@/lib/db";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import { readOutputs } from "./deploymentOutputs";
import { readTags } from "./deploymentAnnotations";
import { emailDeploymentOutcome } from "./releaseEmailNotificationsServer";

/**
 * Tell subscribers a deployment finished. A success names the environments whose branch policy
 * promotes from this one (`nextEnvironments`), so a pipeline can promote the same commit with
 * POST /api/v1/deployments and `promotedFromExecutionId`, through every gate of the next stage.
 * A success also carries the values the workflow reported (`outputs`), for the next stage. Both carry
 * the deployment's `tags`, so subscribers can route by release or hotfix.
 * V19 promotes only when someone, their key, or an automatic promotion rule acting through a key asks:
 * each promotion is a governed deploy.
 * Best-effort; the recorded outcome is the source of truth.
 */
export async function announceDeploymentOutcome(execution: { id: string; organizationId: string; environmentId: string; repositoryFullName: string; sourceCommitSha: string | null; sourceRef: string | null; workflowUrl?: string | null }, conclusion: string | null): Promise<void> {
  const succeeded = conclusion === "success";
  let nextEnvironments: Array<{ id: string; slug: string }> = [];
  let outputs: Record<string, string> = {};
  let tags: string[] = [];
  try {
    const row = await prisma.deploymentExecution.findFirst({ where: { id: execution.id, organizationId: execution.organizationId }, select: { outputs: true, tags: true } });
    outputs = readOutputs(row?.outputs);
    tags = readTags(row?.tags);
  } catch { /* announce without outputs or tags */ }
  if (succeeded) {
    try {
      const policies = await prisma.branchEnvironmentPolicy.findMany({ where: { organizationId: execution.organizationId, requirePromotionFromEnvironmentId: execution.environmentId }, select: { environmentId: true }, take: 20 });
      const ids = [...new Set(policies.map((p) => p.environmentId))];
      if (ids.length) nextEnvironments = await prisma.environment.findMany({ where: { organizationId: execution.organizationId, id: { in: ids } }, select: { id: true, slug: true }, orderBy: { slug: "asc" } });
    } catch { /* announce without promotion hints */ }
  }
  try {
    await dispatchWebhookEvent({
      organizationId: execution.organizationId,
      eventKind: succeeded ? "deployment.succeeded" : "deployment.failed",
      data: {
        deploymentExecutionId: execution.id, environmentId: execution.environmentId, repositoryFullName: execution.repositoryFullName,
        commitSha: execution.sourceCommitSha, ref: execution.sourceRef, conclusion, workflowUrl: execution.workflowUrl ?? null, tags,
        ...(succeeded ? { nextEnvironments, outputs } : {}),
      },
      fireImmediately: true,
    });
  } catch { /* best-effort */ }
  // Email the members who subscribed to this outcome; never blocks or fails the announcement.
  await emailDeploymentOutcome(execution, conclusion).catch(() => undefined);
}
