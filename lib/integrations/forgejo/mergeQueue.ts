/**
 * Merge queue for V19 Code (pure, no IO).
 *
 * People add pull requests that are ready to merge. V19 tests each one together with main and every
 * pull request ahead of it in the queue, on a branch of its own (v19-queue/<base>/pr-<n>), and merges
 * them one at a time in order once that combined change passes the checks. Tests run ahead
 * speculatively: entry 2 is tested on top of entry 1's test branch while entry 1 is still being tested,
 * so a queue of five takes about as long as one test, not five. If one fails, it leaves the queue and
 * everything behind it is tested again without it.
 *
 * This file decides what happens on each tick from the facts the server gathered; the server
 * (mergeQueueServer.ts) carries the actions out.
 */

export type QueueState = "queued" | "testing" | "passed" | "merged" | "failed" | "removed";
export const ACTIVE_STATES: readonly QueueState[] = ["queued", "testing", "passed"];

export interface QueueEntry {
  id: string;
  number: number;
  /** The pull request's head when it was added; a new push takes it out of the queue. */
  headSha: string;
  state: QueueState;
  /** Branch the combined change is tested on, while testing. */
  testBranch: string | null;
  /** Commit of the combined change (base + everything ahead + this pull request). */
  testSha: string | null;
  /** The queue entry this one was tested on top of, or null when tested on the base branch itself. */
  testedOnEntryId: string | null;
  testStartedAt: Date | null;
  enqueuedAt: Date;
}

/** How many pull requests are tested at once, each on top of the ones ahead. */
export const MAX_TESTING = 5;
/** A test with checks still running after this long fails. */
export const CHECK_TIMEOUT_MS = 60 * 60_000;
/** With no required checks, wait this long for any check to report before treating the test as having none. */
export const NO_CHECKS_GRACE_MS = 10 * 60_000;

export function queueBranchName(baseRef: string, number: number): string {
  return `v19-queue/${baseRef}/pr-${number}`;
}

export interface CheckStatus { context: string; state: string }

export type ChecksOutcome =
  | { kind: "running"; waitingFor: string[] }
  | { kind: "passed"; contexts: string[] }
  | { kind: "passed_without_checks" }
  | { kind: "failed"; contexts: string[] }
  | { kind: "timed_out"; waitingFor: string[] };

/** Contexts that describe the pull request rather than the code; never counted on a queue branch. */
const IGNORED_CONTEXTS = new Set(["v19/merge-check"]);

/**
 * Whether the checks on a test commit passed. With required checks from branch protection, all of
 * them must succeed (others are ignored). Without, every check that reported must succeed; if none
 * reported within the grace period the test counts as passed without checks, which V19 says plainly.
 */
export function checksOutcome(statuses: CheckStatus[], required: string[] | null, startedAt: Date, now: Date): ChecksOutcome {
  const latest = new Map<string, string>();
  for (const status of statuses) if (!IGNORED_CONTEXTS.has(status.context) && !latest.has(status.context)) latest.set(status.context, status.state);
  const wanted = required && required.length > 0 ? required.filter((context) => !IGNORED_CONTEXTS.has(context)) : null;
  const elapsed = now.getTime() - startedAt.getTime();
  const contexts = wanted ?? [...latest.keys()];
  const failed = contexts.filter((context) => latest.get(context) === "failure" || latest.get(context) === "error");
  if (failed.length > 0) return { kind: "failed", contexts: failed.sort() };
  const waiting = contexts.filter((context) => latest.get(context) !== "success");
  if (contexts.length > 0 && waiting.length === 0) return { kind: "passed", contexts: [...contexts].sort() };
  if (!wanted && contexts.length === 0) {
    return elapsed >= NO_CHECKS_GRACE_MS ? { kind: "passed_without_checks" } : { kind: "running", waitingFor: [] };
  }
  if (elapsed >= CHECK_TIMEOUT_MS) return { kind: "timed_out", waitingFor: waiting.sort() };
  return { kind: "running", waitingFor: waiting.sort() };
}

export type RemoveReason = "closed" | "merged_elsewhere" | "new_commits";
export type FailReason = "checks_failed" | "checks_timed_out" | "conflicts" | "merge_refused";

export interface EntryFacts {
  /** The pull request as the server has it now, or null when it can't be found. */
  pull: { state: "open" | "closed" | "merged"; headSha: string } | null;
  /** For a testing entry: the checks on its test commit. */
  checks?: ChecksOutcome;
}

export type QueueAction =
  | { kind: "remove"; id: string; reason: RemoveReason }
  | { kind: "fail"; id: string; reason: FailReason; contexts?: string[] }
  | { kind: "requeue"; id: string }
  | { kind: "mark_passed"; id: string; withoutChecks: boolean }
  | { kind: "merge"; id: string }
  | { kind: "start"; id: string; onEntryId: string | null };

/** Active entries in queue order (first added first). */
export function inQueueOrder<T extends QueueEntry>(entries: T[]): T[] {
  return entries
    .filter((entry) => ACTIVE_STATES.includes(entry.state))
    .sort((a, b) => a.enqueuedAt.getTime() - b.enqueuedAt.getTime() || a.number - b.number);
}

/**
 * What to do this tick. Entries that left the queue (closed, new commits, failed) take every test
 * built on top of them back to "queued", so those are rebuilt without them. Only the first entry
 * merges, and only once its own combined test passed. New tests start behind the last running one.
 */
export function planQueue(entries: QueueEntry[], facts: Map<string, EntryFacts>): QueueAction[] {
  const order = inQueueOrder(entries);
  const actions: QueueAction[] = [];
  const state = new Map(order.map((entry) => [entry.id, entry.state]));
  let broken = false; // an entry ahead left or failed: tests behind it are built on something that won't merge

  const survivors: QueueEntry[] = [];
  for (const entry of order) {
    const fact = facts.get(entry.id);
    const pull = fact?.pull ?? null;
    if (!pull || pull.state === "closed") { actions.push({ kind: "remove", id: entry.id, reason: "closed" }); broken = true; continue; }
    if (pull.state === "merged") { actions.push({ kind: "remove", id: entry.id, reason: "merged_elsewhere" }); broken = true; continue; }
    if (pull.headSha !== entry.headSha) { actions.push({ kind: "remove", id: entry.id, reason: "new_commits" }); broken = true; continue; }
    if (broken && entry.state !== "queued") {
      actions.push({ kind: "requeue", id: entry.id });
      state.set(entry.id, "queued");
      survivors.push(entry);
      continue;
    }
    if (entry.state === "testing" && fact?.checks) {
      const checks = fact.checks;
      if (checks.kind === "failed" || checks.kind === "timed_out") {
        actions.push({ kind: "fail", id: entry.id, reason: checks.kind === "failed" ? "checks_failed" : "checks_timed_out", contexts: checks.kind === "failed" ? checks.contexts : checks.waitingFor });
        broken = true;
        continue;
      }
      if (checks.kind === "passed" || checks.kind === "passed_without_checks") {
        actions.push({ kind: "mark_passed", id: entry.id, withoutChecks: checks.kind === "passed_without_checks" });
        state.set(entry.id, "passed");
      }
    }
    survivors.push(entry);
  }

  const head = survivors[0];
  if (head && state.get(head.id) === "passed") actions.push({ kind: "merge", id: head.id });

  // Start tests in order behind the last entry being tested, at most MAX_TESTING at once.
  let running = survivors.filter((entry) => state.get(entry.id) === "testing" || state.get(entry.id) === "passed").length;
  let previous: QueueEntry | null = null;
  for (const entry of survivors) {
    const now = state.get(entry.id);
    if (now === "queued") {
      if (running >= MAX_TESTING) break;
      // The entry ahead must have its test branch already (or be about to merge onto the base).
      actions.push({ kind: "start", id: entry.id, onEntryId: previous ? previous.id : null });
      state.set(entry.id, "testing");
      running += 1;
      // A new test can't be built on one started in this same tick (its branch doesn't exist yet).
      break;
    }
    previous = entry;
  }
  return actions;
}

export interface QueuePlace { state: QueueState; position: number; total: number; line: string }

/** Where one pull request stands in its target branch's queue, or null when it isn't queued. */
export function queuePlace<T extends QueueEntry & { baseRef: string }>(entries: T[], number: number): QueuePlace | null {
  const entry = entries.find((candidate) => candidate.number === number && ACTIVE_STATES.includes(candidate.state));
  if (!entry) return null;
  const line = inQueueOrder(entries.filter((candidate) => candidate.baseRef === entry.baseRef));
  const position = line.findIndex((candidate) => candidate.id === entry.id) + 1;
  return { state: entry.state, position, total: line.length, line: queueLine(entry, position, line.length) };
}

/** Where a pull request stands in the queue, in plain words for the page and the list. */
export function queueLine(entry: QueueEntry, position: number, total: number): string {
  if (entry.state === "passed") return position === 1 ? "Passed with everything ahead of it; merging now." : `Passed; merges after the ${position - 1} ahead of it.`;
  if (entry.state === "testing") return position === 1 ? "Being tested on the latest base." : `Being tested together with the ${position - 1} ahead of it.`;
  return position === 1 ? "Next to be tested." : `Waiting: ${position} of ${total} in the queue.`;
}

export const REMOVE_TEXT: Record<RemoveReason, string> = {
  closed: "the pull request was closed",
  merged_elsewhere: "the pull request was merged outside the queue",
  new_commits: "new commits were pushed (add it again once they're reviewed)",
};

export const FAIL_TEXT: Record<FailReason, string> = {
  checks_failed: "checks failed when tested together with the pull requests ahead of it",
  checks_timed_out: "checks didn't finish within an hour",
  conflicts: "it conflicts with the base branch or a pull request ahead of it",
  merge_refused: "the merge was refused (the merge check or the server's branch protection)",
};
