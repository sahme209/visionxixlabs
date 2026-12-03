import "server-only";

import { prisma } from "@/lib/db";
import { uniqueGithubRepositories } from "@/lib/connectors/github/releaseEvidence";
import { decideReleaseRequestLink, type ReleaseRequestLinkDecision } from "@/lib/releaseops/releaseRequestLink";

/** Read the release request in this workspace and decide whether a deploy of the repository may be linked to it. Throws when it can't be read. */
export async function checkReleaseRequestLink(organizationId: string, releaseRequestId: string, repositoryFullName: string): Promise<ReleaseRequestLinkDecision> {
  const row = await prisma.tauriDeploymentRequest.findFirst({
    where: { id: releaseRequestId, organizationId },
    select: { id: true, status: true, submittedAt: true, closedAt: true, intakeJson: true },
  });
  if (!row) return decideReleaseRequestLink(null, repositoryFullName);
  const intake = row.intakeJson && typeof row.intakeJson === "object" ? row.intakeJson as { repositoryUrls?: unknown } : {};
  const urls = Array.isArray(intake.repositoryUrls) ? intake.repositoryUrls.filter((u): u is string => typeof u === "string") : [];
  const githubRepositories = uniqueGithubRepositories(urls, 50).map(({ owner, repository }) => `${owner}/${repository}`);
  return decideReleaseRequestLink({ id: row.id, status: row.status, submittedAt: row.submittedAt, closedAt: row.closedAt, githubRepositories }, repositoryFullName);
}
