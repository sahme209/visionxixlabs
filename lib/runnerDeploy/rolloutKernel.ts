/**
 * Rolling deploys across several V19 Runner servers, the pure side. A target names its servers in order and a
 * rolling window ("all", a count, or a percentage). A deploy becomes one job per server, split into batches.
 * The next batch starts only after every server in the batch before it succeeded. Any failure stops the
 * rollout: servers not yet started are never touched, and servers already running finish their own steps
 * (stopping one half-way through a step would leave it in a worse state than either version).
 * No runtime imports: the store, the cockpit and the desktop read it as is.
 */

import { awaitsDecision, isSkipped } from "./guidedFailure";

export const ROLLOUT_MAX_SERVERS = 20;
/** Held: waiting for an earlier batch. Released to queued when its turn comes, cancelled if the rollout stops. */
export const ROLLOUT_HELD = "held";
export const ROLLOUT_STOPPED_REASON = "rollout_stopped";

export type RolloutWindow = { kind: "all" } | { kind: "count"; size: number } | { kind: "percent"; percent: number };

/** "all" (or empty), "1".."20", or "10%".."100%". Anything else is refused, never guessed. */
export function parseRolloutWindow(raw: unknown): { ok: true; window: RolloutWindow } | { ok: false; error: "rollout_window_invalid" } {
  if (raw === null || raw === undefined || raw === "" || raw === "all") return { ok: true, window: { kind: "all" } };
  if (typeof raw !== "string") return { ok: false, error: "rollout_window_invalid" };
  const percent = /^(\d{1,3})%$/.exec(raw);
  if (percent) {
    const value = Number(percent[1]);
    return value >= 10 && value <= 100 ? { ok: true, window: { kind: "percent", percent: value } } : { ok: false, error: "rollout_window_invalid" };
  }
  if (/^\d{1,2}$/.test(raw)) {
    const size = Number(raw);
    return size >= 1 && size <= ROLLOUT_MAX_SERVERS ? { ok: true, window: { kind: "count", size } } : { ok: false, error: "rollout_window_invalid" };
  }
  return { ok: false, error: "rollout_window_invalid" };
}

/** The stored form of a window: null for all at once. */
export function rolloutWindowText(window: RolloutWindow): string | null {
  if (window.kind === "all") return null;
  return window.kind === "count" ? String(window.size) : `${window.percent}%`;
}

/** How many servers run together. A percentage rounds up, so a window is never empty. */
export function batchSize(window: RolloutWindow, servers: number): number {
  if (servers <= 0) return 0;
  if (window.kind === "all") return servers;
  if (window.kind === "count") return Math.min(window.size, servers);
  return Math.min(servers, Math.max(1, Math.ceil((servers * window.percent) / 100)));
}

/** Servers in order, split into batches. */
export function rolloutBatches<T>(servers: readonly T[], window: RolloutWindow): T[][] {
  const size = batchSize(window, servers.length);
  const batches: T[][] = [];
  for (let i = 0; i < servers.length; i += size) batches.push(servers.slice(i, i + size));
  return batches;
}

/** Plain words for the target editor and the preflight. */
export function rolloutWindowLabel(window: RolloutWindow, servers: number): string {
  if (servers <= 1) return "On one server";
  const size = batchSize(window, servers);
  if (size >= servers) return `On all ${servers} servers at once`;
  const batches = Math.ceil(servers / size);
  return `${size === 1 ? "One server" : `${size} servers`} at a time, in ${batches} batches; each batch must succeed before the next starts`;
}

const FINAL = new Set(["succeeded", "failed", "cancelled", "timed_out"]);
const WENT_WRONG = new Set(["failed", "cancelled", "timed_out"]);

export type RolloutJob = {
  id: string;
  serverId: string;
  batch: number;
  status: string;
  reason: string | null;
  failedStep: string | null;
  finishedAt: Date | string | null;
  /** Guided failure (guidedFailure.ts): "ask" pauses on a failure instead of stopping. */
  onFailure?: string | null;
  decision?: string | null;
};

export type RolloutStep = {
  /** Held jobs whose batch is now due: move them to queued. */
  release: string[];
  /** Jobs that never started and never will, because the rollout stopped. */
  cancel: string[];
  /** Set once every job is final: how the deployment execution ends. */
  close: null | { status: "succeeded" | "failed" | "cancelled" | "timed_out"; cause: RolloutJob | null };
  /** Failed servers waiting for a person (guided failure): nothing else is released meanwhile. */
  waiting?: string[];
};

const finishedMs = (job: RolloutJob) => (job.finishedAt ? new Date(job.finishedAt).getTime() : Number.POSITIVE_INFINITY);

/** The job that stopped the rollout: the first to go wrong for its own reason (not one cancelled because of it). */
export function rolloutCause(jobs: readonly RolloutJob[]): RolloutJob | null {
  const own = jobs.filter((job) => WENT_WRONG.has(job.status) && job.reason !== ROLLOUT_STOPPED_REASON && !awaitsDecision(job) && !isSkipped(job));
  return own.sort((a, b) => finishedMs(a) - finishedMs(b) || a.batch - b.batch)[0] ?? null;
}

/**
 * What to do next with one rollout, from its jobs as they are now. Safe to call any number of times and from
 * two places at once: it only ever asks for held → queued, queued/held → cancelled, and one close.
 */
export function rolloutStep(jobs: readonly RolloutJob[]): RolloutStep {
  if (jobs.length === 0) return { release: [], cancel: [], close: null };
  const cause = rolloutCause(jobs);
  if (cause) {
    const cancel = jobs.filter((job) => job.status === ROLLOUT_HELD || job.status === "queued").map((job) => job.id);
    const stillRunning = jobs.some((job) => job.status === "running");
    const close = !stillRunning && jobs.every((job) => FINAL.has(job.status) || cancel.includes(job.id))
      ? { status: cause.status as "failed" | "cancelled" | "timed_out", cause }
      : null;
    return { release: [], cancel, close };
  }
  const waiting = jobs.filter(awaitsDecision).map((job) => job.id);
  if (waiting.length) return { release: [], cancel: [], close: null, waiting };
  const open = jobs.filter((job) => !FINAL.has(job.status));
  const done = (job: RolloutJob) => job.status === "succeeded" || isSkipped(job);
  // Every job ended, none for its own reason, yet some never ran: a person stopped the rollout between batches.
  // With servers skipped, it went out only if at least one server really did.
  if (open.length === 0) return { release: [], cancel: [], close: { status: jobs.every(done) && jobs.some((job) => job.status === "succeeded") ? "succeeded" : "cancelled", cause: null } };
  const current = Math.min(...open.map((job) => job.batch));
  const earlierDone = jobs.filter((job) => job.batch < current).every(done);
  const release = earlierDone ? open.filter((job) => job.batch === current && job.status === ROLLOUT_HELD).map((job) => job.id) : [];
  return { release, cancel: [], close: null };
}

export type RolloutServerView = { serverId: string; serverName: string | null; batch: number; status: string; reason?: string | null; failedStep: string | null; jobId: string; onFailure?: string | null; decision?: string | null };

/** The status a person reads for a server that waits for their decision: it is paused, not over. */
export const NEEDS_DECISION = "needs_decision";
type ViewJob = Pick<RolloutServerView, "status" | "reason" | "batch"> & { onFailure?: string | null; decision?: string | null };
const ownWrong = (s: ViewJob) => WENT_WRONG.has(s.status) && s.reason !== ROLLOUT_STOPPED_REASON && !isSkipped({ id: "", ...s }) && !awaitsDecision({ id: "", ...s });
const waits = (s: ViewJob) => awaitsDecision({ id: "", ...s });

/** Servers no step ever ran on: still held, or cancelled because the rollout stopped before their turn. */
export function untouchedServers<T extends RolloutServerView>(servers: readonly T[]): T[] {
  return servers.filter((s) => s.status === ROLLOUT_HELD || (s.status === "cancelled" && s.reason === ROLLOUT_STOPPED_REASON));
}

const nameOf = (s: { serverName: string | null; serverId: string }) => s.serverName ?? "a server";
export function listNames(names: readonly string[], max = 4): string {
  if (names.length <= max) return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}

/**
 * One plain sentence for the whole rollout, for the audit log, the release record and the cockpit row.
 * It names how far it got, where it stopped and what was never touched.
 */
export function rolloutSentence(servers: readonly RolloutServerView[]): string {
  const total = servers.length;
  const done = servers.filter((s) => s.status === "succeeded");
  const running = servers.filter((s) => s.status === "running");
  const batches = new Set(servers.map((s) => s.batch)).size;
  const untouched = untouchedServers(servers);
  const wrong = servers.filter(ownWrong);
  const skipped = servers.filter((s) => isSkipped({ id: "", ...s }));
  const skippedNote = skipped.length ? ` Went on without ${listNames(skipped.map(nameOf))} (a person's decision; ${skipped.length === 1 ? "it keeps" : "they keep"} the version from before).` : "";
  const paused = servers.filter(waits).sort((a, b) => a.batch - b.batch)[0];
  if (paused && !wrong.length) {
    const what = paused.status === "timed_out" ? `${nameOf(paused)} ran past its time limit or stopped reporting` : paused.failedStep ? `“${paused.failedStep}” failed on ${nameOf(paused)}` : `it failed on ${nameOf(paused)}`;
    const left = servers.filter((s) => s.status === ROLLOUT_HELD || s.status === "queued").length;
    return `Paused after ${done.length} of ${total} servers: ${what}. Waiting for someone to retry it, go on without it, or stop${left ? `; ${left} server${left === 1 ? "" : "s"} not started yet` : ""}.${skippedNote}`;
  }
  const cause = [...wrong].sort((a, b) => a.batch - b.batch)[0];
  if (cause) {
    const where = nameOf(cause);
    const what = cause.status === "timed_out" ? `${where} ran past its time limit or stopped reporting`
      : cause.status === "cancelled" ? (cause.reason === "no_runner_available" ? `no runner on ${where} took it within 30 minutes` : cause.reason === "cancelled_by_person" ? "a person stopped it" : `it was stopped on ${where}`)
      : cause.failedStep ? `“${cause.failedStep}” failed on ${where}` : `it failed on ${where}`;
    const still = running.length ? ` ${listNames(running.map(nameOf))} ${running.length === 1 ? "is" : "are"} finishing the steps already started.` : "";
    const left = untouched.length ? ` Not touched: ${listNames(untouched.map(nameOf))}.` : "";
    return `Stopped after ${done.length} of ${total} servers: ${what}.${still}${left}${skippedNote}`;
  }
  const stopped = servers.filter((s) => s.status === "cancelled" && s.reason === ROLLOUT_STOPPED_REASON);
  if (stopped.length && servers.every((s) => s.status === "succeeded" || stopped.includes(s))) return `Stopped by a person after ${done.length} of ${total} servers. Not touched: ${listNames(stopped.map(nameOf))}.`;
  if (done.length === total) return total === 1 ? "Went out on 1 server." : `Went out on all ${total} servers${batches > 1 ? `, in ${batches} batches` : ""}.`;
  if (skipped.length && done.length + skipped.length === total) return `Went out on ${done.length} of ${total} servers.${skippedNote}`;
  const current = Math.min(...servers.filter((s) => s.status !== "succeeded" && !skipped.includes(s)).map((s) => s.batch));
  const now = servers.filter((s) => s.batch === current);
  const waitingAfter = servers.filter((s) => s.batch > current).length;
  return `${done.length} of ${total} servers done; batch ${current + 1} of ${batches} on ${listNames(now.map(nameOf))}${waitingAfter ? `, ${waitingAfter} waiting after it` : ""}.`;
}

/**
 * The one status a person reads for the whole rollout: running while any server runs or a later batch still
 * waits its turn, the stopping server's own status once it went wrong, succeeded only when every server did.
 */
export function rolloutOverallStatus(servers: ReadonlyArray<ViewJob>): string {
  if (servers.length === 0) return "queued";
  const wrong = servers.filter(ownWrong).sort((a, b) => a.batch - b.batch);
  if (!wrong.length && servers.some(waits)) return NEEDS_DECISION;
  if (servers.length === 1) return servers[0].status;
  if (servers.some((s) => s.status === "running")) return "running";
  if (wrong.length) return wrong[0].status;
  if (servers.every((s) => s.status === "succeeded" || isSkipped({ id: "", ...s }))) return servers.some((s) => s.status === "succeeded") ? "succeeded" : "cancelled";
  if (servers.some((s) => s.status === "queued" || s.status === ROLLOUT_HELD)) return servers.some((s) => s.status === "succeeded") ? "running" : "queued";
  return "cancelled";
}

/** The server a person should look at: the one running now, else the one that stopped the rollout, else the first. */
export function focusServer<T extends ViewJob>(servers: readonly T[]): T {
  return [...servers].filter(waits).sort((a, b) => a.batch - b.batch)[0]
    ?? servers.find((s) => s.status === "running")
    ?? [...servers].filter(ownWrong).sort((a, b) => a.batch - b.batch)[0]
    ?? servers.find((s) => s.status === "queued")
    ?? servers[0];
}
