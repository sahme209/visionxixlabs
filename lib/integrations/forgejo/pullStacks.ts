/**
 * Stacked pull requests on V19 Code (pure, no IO).
 *
 * A stack is a chain of open pull requests where each one targets the branch of the one below it
 * (#2 targets #1's branch, #3 targets #2's). The server keeps them as separate pull requests; this
 * file finds the chains, and decides what V19 does to the pull requests above one that merges:
 * move each onto the merged one's target branch and bring it up to date, so its diff shows only its
 * own change again (after a squash merge the parent's commits would otherwise reappear in it).
 */

export interface StackPull {
  number: number;
  title: string;
  headRef: string;
  baseRef: string;
  headSha: string;
  draft: boolean;
  /** owner/name the head branch lives in; a fork's branch can't be another pull request's target. */
  headRepo: string | null;
}

export interface StackEntry {
  number: number;
  title: string;
  headRef: string;
  baseRef: string;
  draft: boolean;
  /** 0 for the bottom of the stack, which targets an ordinary branch. */
  depth: number;
  /** The pull request this one targets, or null at the bottom. */
  parent: number | null;
}

export interface PullStack {
  /** Bottom pull request's number; stable for as long as it is open. */
  id: number;
  /** The ordinary branch the whole stack lands on (main, usually). */
  landsOn: string;
  /** Bottom first, parents before children. */
  entries: StackEntry[];
}

export const MAX_STACK_DEPTH = 20;
/** How many open pull requests V19 reads to find stacks (four pages of 25). */
export const OPEN_PULLS_LIMIT = 100;

function sameRepo(pull: StackPull, repository: string): boolean {
  return pull.headRepo === null || pull.headRepo.toLowerCase() === repository.toLowerCase();
}

/**
 * The pull request whose branch each pull request targets. A branch with two open pull requests
 * from it is ambiguous, so nothing stacks on it; fork branches never count.
 */
function parentsOf(pulls: StackPull[], repository: string): Map<number, number> {
  const byHead = new Map<string, number[]>();
  for (const pull of pulls) {
    if (!sameRepo(pull, repository)) continue;
    byHead.set(pull.headRef, [...(byHead.get(pull.headRef) ?? []), pull.number]);
  }
  const parents = new Map<number, number>();
  for (const pull of pulls) {
    const below = byHead.get(pull.baseRef);
    if (below && below.length === 1 && below[0] !== pull.number) parents.set(pull.number, below[0]);
  }
  return parents;
}

/** Every stack of two or more open pull requests in a repository, largest first. */
export function buildStacks(pulls: StackPull[], repository: string): PullStack[] {
  const parents = parentsOf(pulls, repository);
  const byNumber = new Map(pulls.map((pull) => [pull.number, pull]));
  const children = new Map<number, number[]>();
  for (const [child, parent] of parents) children.set(parent, [...(children.get(parent) ?? []), child].sort((a, b) => a - b));

  // A pull request whose chain loops back to itself (a targets b, b targets a) has no bottom.
  const bottomOf = (number: number): number | null => {
    const seen = new Set<number>();
    let at = number;
    while (parents.has(at)) {
      if (seen.has(at) || seen.size > MAX_STACK_DEPTH) return null;
      seen.add(at);
      at = parents.get(at)!;
    }
    return at;
  };

  const stacks: PullStack[] = [];
  for (const pull of pulls) {
    if (parents.has(pull.number) || !children.has(pull.number) || bottomOf(pull.number) !== pull.number) continue;
    const entries: StackEntry[] = [];
    const walk = (number: number, depth: number, parent: number | null) => {
      const row = byNumber.get(number);
      if (!row || depth > MAX_STACK_DEPTH) return;
      entries.push({ number, title: row.title, headRef: row.headRef, baseRef: row.baseRef, draft: row.draft, depth, parent });
      for (const child of children.get(number) ?? []) walk(child, depth + 1, number);
    };
    walk(pull.number, 0, null);
    stacks.push({ id: pull.number, landsOn: pull.baseRef, entries });
  }
  return stacks.sort((a, b) => b.entries.length - a.entries.length || a.id - b.id);
}

/** The stack a pull request belongs to, if any. */
export function stackOf(stacks: PullStack[], number: number): PullStack | null {
  return stacks.find((stack) => stack.entries.some((entry) => entry.number === number)) ?? null;
}

/**
 * The open pull requests directly above one that just merged: each targets the merged branch and
 * moves to the merged one's target, then is brought up to date with it. Those further up keep
 * targeting their own parent, which is still open. V19 merges without deleting the branch first and
 * deletes it only after every pull request above has moved, so none is closed with its base gone.
 */
export interface RestackStep { number: number; to: string }

export function restackPlan(merged: { headRef: string; baseRef: string; headRepo: string | null }, open: StackPull[], repository: string): RestackStep[] {
  if (merged.headRepo !== null && merged.headRepo.toLowerCase() !== repository.toLowerCase()) return [];
  if (merged.headRef === merged.baseRef) return [];
  return open
    .filter((pull) => sameRepo(pull, repository) && pull.baseRef === merged.headRef)
    .map((pull) => ({ number: pull.number, to: merged.baseRef }))
    .sort((a, b) => a.number - b.number);
}

/** Outcome of restacking one pull request, as shown to the person and kept in the audit log. */
export type RestackOutcome =
  | { number: number; ok: true; updatedSha: string | null }
  | { number: number; ok: false; error: "retarget_failed" | "has_conflicts" | "update_failed" | "needs_signed_update" };

/** One sentence for the merge result, in plain words. */
export function restackSentence(merged: number, to: string, outcomes: RestackOutcome[]): string {
  if (outcomes.length === 0) return "";
  const moved = outcomes.filter((o) => o.ok).map((o) => `#${o.number}`);
  const conflicts = outcomes.filter((o) => !o.ok && o.error === "has_conflicts").map((o) => `#${o.number}`);
  const unsigned = outcomes.filter((o) => !o.ok && o.error === "needs_signed_update").map((o) => `#${o.number}`);
  const failed = outcomes.filter((o) => !o.ok && o.error !== "has_conflicts" && o.error !== "needs_signed_update").map((o) => `#${o.number}`);
  const parts: string[] = [];
  if (moved.length) parts.push(`${list(moved)} ${moved.length === 1 ? "was" : "were"} stacked on #${merged} and now ${moved.length === 1 ? "targets" : "target"} ${to}, brought up to date`);
  if (conflicts.length) parts.push(`${list(conflicts)} now ${conflicts.length === 1 ? "targets" : "target"} ${to} but ${conflicts.length === 1 ? "conflicts" : "conflict"} with it: update ${conflicts.length === 1 ? "that branch" : "those branches"} by hand`);
  if (unsigned.length) parts.push(`${list(unsigned)} now ${unsigned.length === 1 ? "targets" : "target"} ${to}, which requires signed commits the server wouldn't sign here, so V19 left ${unsigned.length === 1 ? "its branch as it was" : "their branches as they were"}: rebase and push signed commits`);
  if (failed.length) parts.push(`V19 couldn't move ${list(failed)} onto ${to}; ${failed.length === 1 ? "it still targets" : "they still target"} the merged branch, which was kept`);
  return `${parts.join(". ")}.`;
}

function list(items: string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
