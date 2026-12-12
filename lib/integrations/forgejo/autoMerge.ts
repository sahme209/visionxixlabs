/**
 * Merge when ready, for V19 Code (pure, no IO).
 *
 * A person who may merge switches it on for a pull request that isn't ready yet: still waiting on
 * approvals, checks, a change ticket, code owners or open conversations. V19 then looks again every
 * minute and merges it as that person the moment V19's merge check passes on the exact head, or, when
 * they chose so, adds it to the target branch's merge queue instead. Gitea and Forgejo have their own
 * "merge when checks succeed", but it only knows the server's own checks; this one waits for every
 * V19 rule as well, and every merge still goes through mergePullFromV19, which checks everything again.
 *
 * It is stored as a merge queue entry in the state "waiting" (no extra table): style, branch deletion,
 * who switched it on and the head they saw. A new push switches it off, because the person switched it
 * on for the commits they had looked at; so do closing, merging elsewhere, and two weeks without the
 * pull request becoming ready. This file decides what to do with one waiting pull request; the server
 * (mergeQueueServer.ts) gathers the facts and carries the decision out.
 */

/** A waiting pull request turns itself off after this long. */
export const AUTO_MERGE_MAX_MS = 14 * 24 * 60 * 60_000;
/** At most this many pull requests wait at once in one workspace (each costs a check every minute). */
export const MAX_WAITING_PER_WORKSPACE = 50;
/** Server refusals of a ready pull request's merge before it is switched off. */
export const MAX_AUTO_MERGE_ATTEMPTS = 3;
/** The value of `reason` while waiting, when the person chose to go through the merge queue. */
export const VIA_QUEUE = "via_queue";
/** How a merge when ready ended is stored as `auto:<how>` (how = an OffReason, "merged" or "joined_queue"), so the queue's own history leaves it out. */
export const AUTO_PREFIX = "auto:";

export type OffReason = "closed" | "merged_elsewhere" | "new_commits" | "expired" | "merge_refused" | "by_person";

export interface WaitingEntry {
  /** The head the person saw when switching it on. */
  headSha: string;
  /** When it was switched on. */
  enqueuedAt: Date;
  /** Add to the merge queue when ready rather than merge directly. */
  viaQueue: boolean;
}

export interface WaitingFacts {
  /** The pull request as the server has it now, or null when it can't be found. */
  pull: { state: "open" | "closed" | "merged"; headSha: string; draft: boolean; mergeable: boolean | null } | null;
  /** V19's merge check on the current head, or null when it couldn't be worked out this time. */
  verdict: { state: "success" | "pending" | "failure"; reasons: string[] } | null;
}

export type WaitingDecision =
  | { kind: "off"; reason: Exclude<OffReason, "merge_refused" | "by_person"> }
  | { kind: "wait"; waitingOn: string[] }
  | { kind: "merge" }
  | { kind: "join_queue" };

/**
 * What to do with one waiting pull request now. Leaving (closed, merged, new commits, expired) comes
 * first; then it merges (or joins the queue) only when the merge check passes, the server sees no
 * conflict and it isn't a draft. Anything not known means wait, never merge.
 */
export function decideWaiting(entry: WaitingEntry, facts: WaitingFacts, now: Date): WaitingDecision {
  const pull = facts.pull;
  if (!pull || pull.state === "closed") return { kind: "off", reason: "closed" };
  if (pull.state === "merged") return { kind: "off", reason: "merged_elsewhere" };
  if (pull.headSha !== entry.headSha) return { kind: "off", reason: "new_commits" };
  if (now.getTime() - entry.enqueuedAt.getTime() >= AUTO_MERGE_MAX_MS) return { kind: "off", reason: "expired" };
  const waitingOn: string[] = [];
  if (pull.draft) waitingOn.push("it's still a draft");
  if (pull.mergeable === false) waitingOn.push("it conflicts with the target branch");
  if (!facts.verdict) waitingOn.push("V19 couldn't check it this time");
  else if (facts.verdict.state !== "success") waitingOn.push(...(facts.verdict.reasons.length ? facts.verdict.reasons : ["the merge check hasn't passed"]));
  if (waitingOn.length > 0) return { kind: "wait", waitingOn: waitingOn.slice(0, 20) };
  return entry.viaQueue ? { kind: "join_queue" } : { kind: "merge" };
}

export const OFF_TEXT: Record<OffReason, string> = {
  closed: "the pull request was closed",
  merged_elsewhere: "the pull request was merged another way",
  new_commits: "new commits were pushed (switch it on again once they're reviewed)",
  expired: "it waited two weeks without becoming ready",
  merge_refused: "the merge was refused when it became ready",
  by_person: "switched off",
};

/** How a merge when ready ended, in plain words, from its stored reason; null for anything else. */
export function autoMergeEnding(reason: string | null): string | null {
  if (!reason?.startsWith(AUTO_PREFIX)) return null;
  const how = reason.slice(AUTO_PREFIX.length);
  if (how === "merged") return "merged it once it was ready";
  if (how === "joined_queue") return "handed it to the merge queue";
  if (how === "by_person") return "was switched off by a person";
  return how in OFF_TEXT ? `was switched off: ${OFF_TEXT[how as OffReason]}` : "was switched off";
}

/** What a waiting pull request is waiting on, in plain words for the page and the list. */
export function waitingLine(entry: WaitingEntry, waitingOn: string[]): string {
  const then = entry.viaQueue ? "V19 adds it to the merge queue" : "V19 merges it";
  if (waitingOn.length === 0) return `${then} on the next check, within a minute.`;
  const first = waitingOn.slice(0, 2).join("; ");
  const more = waitingOn.length > 2 ? ` (and ${waitingOn.length - 2} more)` : "";
  return `Waiting on: ${first}${more}. ${then} as soon as that's done.`;
}

/** The time left before a waiting pull request turns itself off, in whole days (at least 0). */
export function daysLeft(entry: Pick<WaitingEntry, "enqueuedAt">, now: Date): number {
  return Math.max(0, Math.ceil((entry.enqueuedAt.getTime() + AUTO_MERGE_MAX_MS - now.getTime()) / (24 * 60 * 60_000)));
}
