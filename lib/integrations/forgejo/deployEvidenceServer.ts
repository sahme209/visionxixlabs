import "server-only";

import { prisma } from "@/lib/db";
import { PREVIEW_TARGET, UNREADABLE_DEPLOYMENTS, type DeploymentEvidence } from "./deployRule";

/**
 * Where a V19 Code pull request's head commit went out, from V19's own records,
 * for the "deploy before merging" rule. A target is deployed when:
 *
 * - environment: a V19 governed deploy of this repository and exact commit
 *   completed with success there, or a V19 Hosting release of it became
 *   healthy there (it may since have been replaced by a later release);
 * - `preview`: the pull request's V19 Hosting preview is healthy on this exact
 *   commit now.
 *
 * Any read that fails, or a slug that no longer names an environment of the
 * workspace, makes the evidence incomplete so the rule doesn't pass.
 */
export async function loadDeploymentEvidence(
  organizationId: string,
  repositoryFullName: string,
  pull: { number: number; headSha: string },
  targets: readonly string[],
): Promise<DeploymentEvidence> {
  if (targets.length === 0) return { complete: true, deployed: [] };
  const sha = pull.headSha.toLowerCase();
  if (!/^[0-9a-f]{7,64}$/.test(sha)) return UNREADABLE_DEPLOYMENTS;
  const repo = { equals: repositoryFullName, mode: "insensitive" as const };
  try {
    const deployed: string[] = [];
    const slugs = targets.filter((target) => target !== PREVIEW_TARGET);
    if (slugs.length > 0) {
      const envs = await prisma.environment.findMany({ where: { organizationId, slug: { in: slugs } }, select: { id: true, slug: true } });
      if (envs.length !== slugs.length) return UNREADABLE_DEPLOYMENTS;
      const envIds = envs.map((env) => env.id);
      const [runs, releases] = await Promise.all([
        prisma.deploymentExecution.findMany({
          where: { organizationId, environmentId: { in: envIds }, repositoryFullName: repo, sourceCommitSha: sha, status: "completed", conclusion: "success", rollbackOfExecutionId: null },
          select: { environmentId: true },
          take: 50,
        }),
        prisma.hostingRollout.findMany({
          where: { organizationId, environmentId: { in: envIds }, repositoryFullName: repo, commitSha: sha, kind: "release", status: { in: ["healthy", "superseded"] }, finishedAt: { not: null } },
          select: { environmentId: true },
          take: 50,
        }),
      ]);
      const ok = new Set([...runs, ...releases].map((row) => row.environmentId));
      for (const env of envs) if (ok.has(env.id)) deployed.push(env.slug);
    }
    if (targets.includes(PREVIEW_TARGET)) {
      const preview = await prisma.hostingRollout.findFirst({
        where: { organizationId, repositoryFullName: repo, kind: "preview", pullRequestNumber: pull.number, commitSha: sha, status: "healthy", removedAt: null },
        select: { id: true },
      });
      if (preview) deployed.push(PREVIEW_TARGET);
    }
    return { complete: true, deployed };
  } catch {
    return UNREADABLE_DEPLOYMENTS;
  }
}
