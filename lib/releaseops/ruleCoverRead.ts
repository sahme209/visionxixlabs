import "server-only";

import { prisma } from "@/lib/db";
import type { CoverData } from "./ruleCover";

/**
 * Reads what the Cover picture draws for one workspace: every repository, every environment and every
 * branch deploy rule between them. Read-only. Returns null when any of the three cannot be read, because
 * a picture of coverage with a missing side would show gaps that are not there.
 */
export async function readRuleCover(organizationId: string): Promise<CoverData | null> {
  try {
    const [repositories, environments, rules] = await Promise.all([
      prisma.repository.findMany({ where: { organizationId }, orderBy: [{ remoteOwner: "asc" }, { remoteName: "asc" }], take: 200, select: { id: true, remoteOwner: true, remoteName: true } }),
      prisma.environment.findMany({ where: { organizationId }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }], take: 50, select: { id: true, name: true, tier: true } }),
      prisma.branchEnvironmentPolicy.findMany({
        where: { organizationId }, orderBy: [{ priority: "asc" }, { createdAt: "asc" }], take: 500,
        select: {
          id: true, repositoryId: true, environmentId: true, branchPattern: true, enabled: true, priority: true,
          requirePrLink: true, requireTestsPassing: true, requirePromotionFromEnvironmentId: true, requireSignedCommits: true,
          requireIndependentApprover: true, requireHumanReviewForAgentChanges: true, requireChangeTicket: true,
          requireCodeowners: true, requireReleaseTag: true, requiredCheckNames: true, createdAt: true, updatedAt: true,
        },
      }),
    ]);
    return {
      repositories: repositories.map((r) => ({ id: r.id, name: `${r.remoteOwner}/${r.remoteName}` })),
      environments: environments.map((e) => ({ id: e.id, name: e.name, tier: String(e.tier) })),
      rules: rules.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() })),
    };
  } catch {
    return null;
  }
}
