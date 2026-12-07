/**
 * Which test jobs still need a person: the newest job of each pull request or
 * branch, when that newest job failed or timed out. A later job on the same
 * pull request or branch (passing, running or queued) means someone already
 * moved on, so the older failure stops asking for attention.
 */

export type AttentionJob = {
  id: string; owner: string; name: string; ref: string; prNumber: number | null;
  status: string; createdAt: string;
};

const NEEDS_LOOK = new Set(["failed", "timed_out"]);

/** One key per pull request, or per branch for pushes. */
export function jobLineKey(job: Pick<AttentionJob, "owner" | "name" | "ref" | "prNumber">): string {
  return `${job.owner}/${job.name}\u0000${job.prNumber ? `#${job.prNumber}` : job.ref}`;
}

/** Newest-first jobs that need a look, at most one per pull request or branch. */
export function jobsNeedingLook<T extends AttentionJob>(jobs: readonly T[]): T[] {
  const newest = new Map<string, T>();
  for (const job of jobs) {
    const key = jobLineKey(job);
    const current = newest.get(key);
    if (!current || Date.parse(job.createdAt) > Date.parse(current.createdAt)) newest.set(key, job);
  }
  return [...newest.values()]
    .filter(job => NEEDS_LOOK.has(job.status))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** "Updated just now" / "Updated 3 min ago" for a list that refreshes itself. */
export function readAtLabel(readAt: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - readAt) / 60_000);
  if (minutes < 1) return "Updated just now";
  if (minutes < 60) return `Updated ${minutes} min ago`;
  return `Updated ${Math.floor(minutes / 60)} h ago`;
}
