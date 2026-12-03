import "server-only";

import { prisma } from "@/lib/db";

/**
 * Blocked releases: a commit an owner or admin has marked as not to be deployed anywhere (a bug or a
 * vulnerability was found in it). Every deploy path checks the exact commit it is about to deploy:
 * ordinary and automatic deploys, emergency bypasses and rollbacks. Unblocking keeps the record.
 *
 * Returns the block's reason, null when the commit is not blocked, and undefined when the check could
 * not be made (callers refuse: fail closed).
 */
export async function blockedReleaseFor(organizationId: string, repositoryFullName: string, commitSha: string): Promise<{ reason: string; blockedAt: Date } | null | undefined> {
  try {
    const row = await prisma.blockedRelease.findUnique({
      where: { organizationId_repositoryFullName_commitSha: { organizationId, repositoryFullName: repositoryFullName.toLowerCase(), commitSha: commitSha.toLowerCase() } },
      select: { reason: true, createdAt: true, unblockedAt: true },
    });
    return row && row.unblockedAt === null ? { reason: row.reason, blockedAt: row.createdAt } : null;
  } catch {
    return undefined;
  }
}

/** The refusal body for a blocked commit. */
export function blockedReleaseRefusal(commitSha: string, block: { reason: string }) {
  return { ok: false as const, error: "release_blocked" as const, commitSha, message: `This commit is blocked from deployment: ${block.reason}` };
}
