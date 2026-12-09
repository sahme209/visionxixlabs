import "server-only";

import { prisma } from "@/lib/db";
import { VIA_QUEUE } from "./autoMerge";
import type { ForgejoCodeClient } from "./forgejoCodeClient";
import { ACTIVE_STATES } from "./mergeQueue";
import { freshnessFrom, QUEUE_FRESHNESS, UNREADABLE_FRESHNESS, type FreshnessEvidence } from "./upToDateRule";

/**
 * How far a V19 Code pull request's branch is behind its target branch.
 *
 * A pull request in the merge queue (or set to merge when ready through it) on
 * this exact head counts as up to date, as on GitHub: the queue tests it on top
 * of the current target and merges only when that target still holds exactly
 * what was tested. Otherwise V19 asks the server which target commits the head
 * lacks. Anything V19 can't read is unreadable, never "up to date".
 */
export async function loadFreshnessEvidence(
  organizationId: string,
  client: Pick<ForgejoCodeClient, "compare">,
  repositoryId: string,
  pull: { number: number; headSha: string; targetBranch: string },
  opts: { joiningQueue?: boolean } = {},
): Promise<FreshnessEvidence> {
  // Being added to the queue now: the queue is what brings it up to date.
  if (opts.joiningQueue) return QUEUE_FRESHNESS;
  try {
    const entry = await prisma.codeMergeQueueEntry.findFirst({
      where: {
        organizationId,
        repositoryId,
        number: pull.number,
        headSha: pull.headSha,
        baseRef: pull.targetBranch,
        OR: [{ state: { in: [...ACTIVE_STATES] } }, { state: "waiting", reason: VIA_QUEUE }],
      },
      select: { id: true },
    });
    if (entry) return QUEUE_FRESHNESS;
  } catch {
    // Queue unreadable: fall through and compare the branches, which never wrongly says up to date.
  }
  try {
    // Commits on the target that the head doesn't have.
    return freshnessFrom(await client.compare(pull.headSha, pull.targetBranch));
  } catch {
    return UNREADABLE_FRESHNESS;
  }
}
