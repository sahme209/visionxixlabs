/**
 * The daily workforce digest sweep: one digest per active workspace,
 * a few workspaces at a time, inside a time budget.
 *
 * Before this, workspaces were walked one by one in database order and
 * the walk stopped at the deadline, so with many workspaces the same
 * tail never got a digest. Now the order is shuffled each run, five
 * workspaces run at once, one workspace's failure never stops the
 * others, and workspaces not reached are counted as `deferred`.
 */

import { shuffleInPlace } from "@/lib/cron/fairOrder";

export const DIGESTS_AT_ONCE = 5;

export type DigestOutcome = { digested: boolean; slack: "sent" | "failed" | "none" };

export type DigestSweepResult = {
  workspaces: number;
  digested: number;
  failed: number;
  slackNotified: number;
  slackFailed: number;
  deferred: number;
};

export async function runDigestSweep(
  organizationIds: string[],
  digestOne: (organizationId: string) => Promise<DigestOutcome>,
  options: { budgetMs: number; clock?: () => number; random?: () => number },
): Promise<DigestSweepResult> {
  const clock = options.clock ?? Date.now;
  const deadline = clock() + options.budgetMs;
  const order = shuffleInPlace([...organizationIds], options.random);
  const result: DigestSweepResult = {
    workspaces: organizationIds.length,
    digested: 0,
    failed: 0,
    slackNotified: 0,
    slackFailed: 0,
    deferred: 0,
  };
  for (let i = 0; i < order.length; i += DIGESTS_AT_ONCE) {
    if (clock() >= deadline) {
      result.deferred = order.length - i;
      break;
    }
    const chunk = order.slice(i, i + DIGESTS_AT_ONCE);
    const settled = await Promise.allSettled(chunk.map((id) => digestOne(id)));
    settled.forEach((s, k) => {
      if (s.status === "rejected") {
        result.failed += 1;
        console.warn(
          "[workforce-daily-digest]",
          chunk[k],
          "failed:",
          s.reason instanceof Error ? s.reason.message : s.reason,
        );
        return;
      }
      if (s.value.digested) result.digested += 1;
      if (s.value.slack === "sent") result.slackNotified += 1;
      if (s.value.slack === "failed") result.slackFailed += 1;
    });
  }
  return result;
}
