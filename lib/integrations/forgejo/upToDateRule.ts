/**
 * "Require branches to be up to date before merging" for V19 Code. Pure.
 *
 * GitHub's strict required status checks: a pull request merges only when its
 * branch already holds the target branch's latest commit, so the checks and
 * approvals were given on exactly the code that lands. V19 enforces it in its
 * own merge check (`v19/merge-check`) and again when it merges, per
 * environment (tag `merge:up-to-date`). Like GitHub, the merge queue counts as
 * up to date: it tests each pull request on top of the current target branch
 * and merges only when that branch still holds exactly what was tested.
 */

export const UP_TO_DATE_TAG = "merge:up-to-date" as const;

export function upToDateRuleOn(tags: readonly string[]): boolean {
  return tags.includes(UP_TO_DATE_TAG);
}

/** The environment's tags with the rule switched on or off; other tags untouched. */
export function withUpToDateTag(tags: readonly string[], on: boolean): string[] {
  const rest = tags.filter((tag) => tag !== UP_TO_DATE_TAG);
  return on ? [...rest, UP_TO_DATE_TAG] : rest;
}

/** How far the pull request's branch is behind its target branch. */
export interface FreshnessEvidence {
  /** False when V19 couldn't compare the branches; then the rule never passes. */
  complete: boolean;
  /** Commits on the target branch that the pull request's head doesn't have. */
  behind: number;
  /** Set when the merge queue tests this exact head on top of the target branch. */
  viaQueue?: boolean;
}

export const UNREADABLE_FRESHNESS: FreshnessEvidence = { complete: false, behind: 0 };

/** In the merge queue (or set to merge when ready through it) on this head: counts as up to date. */
export const QUEUE_FRESHNESS: FreshnessEvidence = { complete: true, behind: 0, viaQueue: true };

/** From the server's comparison of head...target; a missing or odd answer is unreadable, never "up to date". */
export function freshnessFrom(compare: { totalCommits: number } | null): FreshnessEvidence {
  if (!compare || !Number.isInteger(compare.totalCommits) || compare.totalCommits < 0) return UNREADABLE_FRESHNESS;
  return { complete: true, behind: compare.totalCommits };
}

export type FreshnessDecision = "up_to_date" | "behind" | "unverifiable";

export function decideFreshness(evidence: FreshnessEvidence | null | undefined): FreshnessDecision {
  if (!evidence || !evidence.complete) return "unverifiable";
  if (evidence.viaQueue) return "up_to_date";
  return evidence.behind === 0 ? "up_to_date" : "behind";
}

/** One sentence for the pull request page. */
export function freshnessLine(evidence: FreshnessEvidence, targetBranch: string): string {
  const decision = decideFreshness(evidence);
  if (decision === "unverifiable") return `V19 couldn't compare this branch with ${targetBranch}, so it can't tell whether it's up to date`;
  if (evidence.viaQueue) return `The merge queue tests it on top of the latest ${targetBranch}`;
  if (decision === "up_to_date") return `Has every commit on ${targetBranch}`;
  return evidence.behind === 1 ? `1 commit behind ${targetBranch}` : `${evidence.behind} commits behind ${targetBranch}`;
}

/** Why V19 won't bring a branch up to date from the pull request page. */
export const NEEDS_SIGNED_UPDATE_TEXT = "The target branch requires signed commits and the server wouldn't sign the update; bring the branch up to date on your machine and push signed commits";
