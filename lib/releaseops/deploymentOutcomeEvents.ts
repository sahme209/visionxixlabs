import "server-only";

import { prisma } from "@/lib/db";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";

/**
 * Tell subscribers a deployment finished. A success names the environments whose branch policy
 * promotes from this one (`nextEnvironments`), so a pipeline can promote the same commit with
 * POST /api/v1/deployments and `promotedFromExecutionId`, through every gate of the next stage.
 * V19 never promotes on its own: each promotion is a governed deploy someone (or their key) asks for.
 * Best-effort; the recorded outcome is the source of truth.
 */
export async function announceDeploymentOutcome(execution: { id: string; organizationId: string; environmentId: string; repositoryFullName: string; sourceCommitSha: string | null; sourceRef: string | null; workflowUrl?: string | null }, conclusion: string | null): Promise<void> {
  const succeeded = conclusion === "success";
  let nextEnvironments: Array<{ id: string; slug: string }> = [];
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
        commitSha: execution.sourceCommitSha, ref: execution.sourceRef, conclusion, workflowUrl: execution.workflowUrl ?? null,
        ...(succeeded ? { nextEnvironments } : {}),
      },
      fireImmediately: true,
    });
  } catch { /* best-effort */ }
}
