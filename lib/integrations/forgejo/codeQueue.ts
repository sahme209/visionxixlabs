import { MERGE_CHECK_CONTEXT } from "./mergeCheck";

/**
 * The Code home's "Needs attention" queue: every open pull request across
 * the workspace's repositories, sorted into the one thing that should happen
 * next. Pure: the page reads the server and V19's approvals, this decides.
 */

export const STALE_AFTER_DAYS = 7;

export type QueueBucket = "ready" | "checks_failing" | "needs_approval" | "blocked" | "stale" | "waiting" | "draft";

/** Display order, most actionable first. */
export const QUEUE_BUCKETS: ReadonlyArray<{ id: QueueBucket; title: string; hint: string }> = [
  { id: "ready", title: "Ready to merge", hint: "V19's merge check passes and no other check is failing." },
  { id: "checks_failing", title: "Checks failing", hint: "A build or test check reported a failure on the latest commit." },
  { id: "needs_approval", title: "Needs approval in V19", hint: "Someone asked for a V19 approval on the latest commit and it is still waiting." },
  { id: "blocked", title: "Blocked by rules", hint: "V19's merge check found a rule this pull request does not meet yet." },
  { id: "stale", title: "Going stale", hint: `No activity for ${STALE_AFTER_DAYS} days or more.` },
  { id: "waiting", title: "Waiting for checks", hint: "Checks are still running or haven't reported yet." },
  { id: "draft", title: "Drafts", hint: "Marked as a draft by its author." },
];


export interface QueueInput {
  repository: { owner: string; name: string };
  pull: { number: number; title: string; draft: boolean; headSha: string; updatedAt: string | null; authorLogin: string; baseRef: string; additions: number | null; deletions: number | null };
  /** Commit statuses on the head commit; null when the server didn't answer. */
  statuses: ReadonlyArray<{ context: string; state: string; description: string }> | null;
  /** Pending V19 merge approval requests on this exact head commit. */
  pendingApprovals: number;
}

export interface QueueItem extends QueueInput {
  bucket: QueueBucket;
  /** Why it is in this bucket, in one line. */
  reason: string;
  quietDays: number | null;
}

const failed = (state: string) => state === "failure" || state === "error";

export function quietDays(updatedAt: string | null, now: Date): number | null {
  if (!updatedAt) return null;
  const at = Date.parse(updatedAt);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, Math.floor((now.getTime() - at) / 86_400_000));
}

export function classifyPull(input: QueueInput, now: Date): QueueItem {
  const quiet = quietDays(input.pull.updatedAt, now);
  const statuses = input.statuses ?? [];
  const check = statuses.find((status) => status.context === MERGE_CHECK_CONTEXT);
  const others = statuses.filter((status) => status.context !== MERGE_CHECK_CONTEXT);
  const failing = others.filter((status) => failed(status.state));
  const item = (bucket: QueueBucket, reason: string): QueueItem => ({ ...input, bucket, reason, quietDays: quiet });

  if (input.pull.draft) return item("draft", "Draft");
  if (failing.length > 0) return item("checks_failing", `${failing[0].context}${failing.length > 1 ? ` and ${failing.length - 1} more` : ""} failed`);
  if (check?.state === "success" && others.every((status) => status.state === "success")) return item("ready", check.description || "Meets V19 rules");
  if (input.pendingApprovals > 0) return item("needs_approval", `${input.pendingApprovals} V19 approval request${input.pendingApprovals === 1 ? "" : "s"} waiting`);
  if (check && failed(check.state)) return item("blocked", check.description || "Doesn't meet V19 rules yet");
  if (quiet !== null && quiet >= STALE_AFTER_DAYS) return item("stale", `Quiet for ${quiet} days`);
  if (!check) return item("waiting", input.statuses === null ? "The server didn't return checks" : "V19 hasn't checked this commit yet");
  return item("waiting", check.description || "Checks are running");
}

export interface CodeQueue {
  buckets: Array<{ id: QueueBucket; title: string; hint: string; items: QueueItem[] }>;
  total: number;
}

/** Sorts every open pull request into its bucket; oldest activity first inside a bucket. */
export function buildCodeQueue(inputs: readonly QueueInput[], now: Date): CodeQueue {
  const items = inputs.map((input) => classifyPull(input, now));
  const buckets = QUEUE_BUCKETS.map((bucket) => ({
    ...bucket,
    items: items
      .filter((item) => item.bucket === bucket.id)
      .sort((a, b) => (b.quietDays ?? -1) - (a.quietDays ?? -1) || `${a.repository.owner}/${a.repository.name}#${a.pull.number}`.localeCompare(`${b.repository.owner}/${b.repository.name}#${b.pull.number}`)),
  }));
  return { buckets, total: items.length };
}
