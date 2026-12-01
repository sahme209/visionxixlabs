import "server-only";

import { prisma } from "@/lib/db";
import { recordGithubDeployment } from "@/lib/connectors/github/githubWriteClient";
import { assertNoGovernanceEnrollmentForMutation, type GovernanceEnrollmentMetadataRepo } from "@/lib/governance/intelligence/enrollmentMetadata";
import { appendAuditEvent, type AuditEventRepo } from "./auditEventResponder";

export const GITHUB_MIRROR_TAG = "github-deployments:mirror";

export function githubMirrorEnabled(tags: readonly string[] | null | undefined): boolean {
  return Array.isArray(tags) && tags.includes(GITHUB_MIRROR_TAG);
}

/** Final GitHub deployment state for a V19 conclusion. A run that built the wrong commit is an error. */
export function githubDeploymentState(conclusion: string | null): "success" | "failure" | "error" {
  if (conclusion === "success") return "success";
  if (conclusion === "source_mismatch") return "error";
  return "failure";
}

/**
 * Show a finished V19 deployment in the repository's GitHub Deployments tab and environment history.
 * Opt in per environment with the `github-deployments:mirror` tag (GitHub sends a `deployment` event,
 * which runs workflows listening for it). Best-effort and audited; the V19 record is the source of truth.
 */
export async function mirrorDeploymentToGithub(input: {
  execution: { id: string; organizationId: string; environmentId: string; sourceCommitSha: string | null; workflowUrl?: string | null };
  conclusion: string | null; owner: string; repo: string; installationToken: string;
}): Promise<void> {
  const { execution } = input;
  try {
    const environment = await prisma.environment.findFirst({ where: { id: execution.environmentId, organizationId: execution.organizationId }, select: { slug: true, tier: true, tags: true } });
    if (!environment || !githubMirrorEnabled(environment.tags) || !execution.sourceCommitSha) return;
    const state = githubDeploymentState(input.conclusion);
    const result = await recordGithubDeployment({
      owner: input.owner, repo: input.repo, commitSha: execution.sourceCommitSha, environment: environment.slug, production: environment.tier === "prod",
      state, logUrl: execution.workflowUrl ?? null, description: `V19 deployment ${execution.id}: ${input.conclusion ?? "finished"}`, v19DeploymentId: execution.id,
      installationToken: input.installationToken,
      beforeWrite: () => assertNoGovernanceEnrollmentForMutation(prisma as unknown as GovernanceEnrollmentMetadataRepo, execution.organizationId),
    });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: execution.organizationId, kind: "release.github_deployment_mirrored", subjectKind: "deployment_execution", subjectId: execution.id,
      outcome: result.ok ? "ok" : "error",
      summary: result.ok ? `Recorded in GitHub Deployments as ${state} (GitHub deployment ${result.data.githubDeploymentId})` : `Could not record in GitHub Deployments: ${result.error}`,
      detailJson: result.ok ? { githubDeploymentId: result.data.githubDeploymentId, state } : { error: result.error },
    }).catch(() => false);
  } catch { /* best-effort */ }
}
