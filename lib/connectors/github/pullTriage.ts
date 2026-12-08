/**
 * Puts open pull requests in the order a reviewer should act on them, with one plain next step each.
 * Pure: the desktop app and the cockpit both sort and label pull request lists with it.
 */

export type PullLane = "tests_failed" | "blocked" | "ready" | "waiting" | "no_rule" | "draft";

export type PullLaneInfo = {
  /** Short word for the lane, used on filter chips. */
  label: string;
  /** What the reader does next, shown on the row. */
  nextStep: string;
  tone: "red" | "green" | "blue" | "neutral";
};

/** Lanes in the order they are shown: what needs someone now first, drafts last. */
export const PULL_LANE_ORDER: readonly PullLane[] = ["tests_failed", "blocked", "ready", "waiting", "no_rule", "draft"];

export const PULL_LANES: Record<PullLane, PullLaneInfo> = {
  tests_failed: { label: "Tests failed", nextStep: "Read why the tests failed", tone: "red" },
  blocked: { label: "Blocked", nextStep: "See what the merge check is missing", tone: "red" },
  ready: { label: "Ready to merge", nextStep: "Review and merge", tone: "green" },
  waiting: { label: "Waiting", nextStep: "Waiting on checks or an approver", tone: "blue" },
  no_rule: { label: "No V19 rule", nextStep: "No deploy rule covers this branch", tone: "neutral" },
  draft: { label: "Draft", nextStep: "Draft, not ready for review", tone: "neutral" },
};

type PullFacts = { draft: boolean; mergeCheck: string | null; tests?: string | null };

/** The one lane a pull request is in. A draft stays a draft whatever its checks say. */
export function pullLane(pull: PullFacts): PullLane {
  if (pull.draft) return "draft";
  if (pull.tests === "failed" || pull.tests === "timed_out") return "tests_failed";
  if (pull.mergeCheck === "failure" || pull.mergeCheck === "error") return "blocked";
  if (pull.mergeCheck === "success") return "ready";
  if (pull.mergeCheck === "pending" || pull.tests === "queued" || pull.tests === "running") return "waiting";
  return "no_rule";
}

export type TriagedPull<P> = { repository: string; pull: P; lane: PullLane };

/**
 * Every open pull request across repositories as one list: by lane, then newest (highest number) first,
 * then by repository name so the order never jumps between reads.
 */
export function triagePulls<P extends PullFacts & { number: number }>(repositories: ReadonlyArray<{ repository: string; pulls: readonly P[] }>): Array<TriagedPull<P>> {
  const rows = repositories.flatMap((repo) => repo.pulls.map((pull) => ({ repository: repo.repository, pull, lane: pullLane(pull) })));
  const rank = (lane: PullLane) => PULL_LANE_ORDER.indexOf(lane);
  return rows.sort((a, b) => rank(a.lane) - rank(b.lane) || b.pull.number - a.pull.number || a.repository.localeCompare(b.repository));
}

/** How many pull requests sit in each lane. */
export function laneCounts(rows: ReadonlyArray<{ lane: PullLane }>): Record<PullLane, number> {
  const counts = Object.fromEntries(PULL_LANE_ORDER.map((lane) => [lane, 0])) as Record<PullLane, number>;
  for (const row of rows) counts[row.lane] += 1;
  return counts;
}

/** "Updated just now" / "Updated 3 min ago": how fresh the list on screen is. */
export function freshnessLabel(readAt: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - readAt) / 60_000);
  if (minutes < 1) return "Updated just now";
  if (minutes < 60) return `Updated ${minutes} min ago`;
  return `Updated ${Math.floor(minutes / 60)} h ago`;
}
