/**
 * Pipeline speed (pure). Turns a repository's recent GitHub Actions runs and their jobs into the
 * numbers behind the "Pipeline speed" card: time from push to result, split into time waiting to
 * start and time running, plus the runner time V19 can give back (runs a newer push had already
 * replaced before they started, and repeat builds of the exact same commit).
 *
 * Everything here is measured from GitHub's own timestamps. Nothing is projected or invented:
 * a run without readable jobs is counted as seen but never measured.
 */

import type { ProviderJob, ProviderRun } from "./runGraph";

export interface SpeedSample { run: ProviderRun; jobs: ProviderJob[] | null }

export interface SpeedStat { median: number; p90: number; count: number }

export interface SupersededCandidate {
  runId: number;
  runNumber: number | null;
  workflowName: string;
  branch: string | null;
  status: string;
  replacedByRunId: number;
  url: string | null;
}

export interface WorkflowSpeed { workflowName: string; runs: number; toResultMedian: number; waitingMedian: number; runningMedian: number }

export interface PipelineSpeedSummary {
  windowDays: number;
  runsSeen: number;
  runsMeasured: number;
  /** All values in minutes, one decimal. */
  toResult: SpeedStat | null;
  waitingToStart: SpeedStat | null;
  running: SpeedStat | null;
  /** Share of the measured push-to-result time spent waiting to start (0..1). */
  waitingShare: number | null;
  superseded: { runs: number; runnerMinutes: number };
  repeatBuilds: { runs: number; runnerMinutes: number };
  /**
   * Hours from the oldest measured run's creation to the newest measured run's result. A busy
   * repository's newest runs can span far less than the window; null without measured runs.
   */
  measuredSpanHours: number | null;
  /** Superseded + repeat-build runner minutes in the measured runs. */
  recoverableRunnerMinutes: number;
  /**
   * recoverableRunnerMinutes / measured days, never fewer than 1 day: a span of a few hours is not
   * scaled up to a day (that would overstate), nor spread over the whole window (that would understate).
   */
  recoverableRunnerMinutesPerDay: number;
  workflows: WorkflowSpeed[];
  /** Runs still queued or running that a newer run of the same workflow and branch already replaced. */
  cancelCandidates: SupersededCandidate[];
}

const ACTIVE = new Set(["queued", "requested", "pending", "waiting", "in_progress"]);
const NOT_STARTED = new Set(["queued", "requested", "pending", "waiting"]);
/** Only push and pull request runs replace each other; schedules and manual runs never do. */
const REPLACEABLE_EVENTS = new Set(["push", "pull_request", "pull_request_target"]);

const ms = (s: string | null | undefined): number | null => {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
};
const round1 = (n: number) => Math.round(n * 10) / 10;

export function stat(values: number[]): SpeedStat | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.round(p * (sorted.length - 1)))];
  const mid = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return { median: round1(mid), p90: round1(at(0.9)), count: sorted.length };
}

/** Timing of one finished run from its jobs; null when it can't be measured honestly. */
export function measureRun(sample: SpeedSample): { toResult: number; running: number; waiting: number; runnerMinutes: number; firstStart: number } | null {
  const { run, jobs } = sample;
  if (run.status !== "completed" || !jobs) return null;
  const created = ms(run.created_at);
  if (created === null) return null;
  const attempt = run.run_attempt ?? 1;
  const intervals: Array<[number, number]> = [];
  for (const job of jobs) {
    if (job.conclusion === "skipped") continue;
    const s = ms(job.started_at), e = ms(job.completed_at);
    if (s === null || e === null || e < s || s < created) continue;
    const jobAttempt = (job as ProviderJob & { run_attempt?: number }).run_attempt;
    if (jobAttempt !== undefined && jobAttempt !== attempt) continue;
    intervals.push([s, e]);
  }
  if (!intervals.length) return null;
  intervals.sort((a, b) => a[0] - b[0]);
  let union = 0;
  let [cs, ce] = intervals[0];
  for (const [s, e] of intervals.slice(1)) {
    if (s > ce) { union += ce - cs; cs = s; ce = e; } else ce = Math.max(ce, e);
  }
  union += ce - cs;
  // A re-run's jobs start long after the run was created; measure re-runs from their own first job.
  const origin = attempt > 1 ? intervals[0][0] : created;
  const end = Math.max(...intervals.map(([, e]) => e));
  const toResult = (end - origin) / 60_000;
  const running = union / 60_000;
  return {
    toResult,
    running,
    waiting: Math.max(0, toResult - running),
    runnerMinutes: intervals.reduce((sum, [s, e]) => sum + (e - s), 0) / 60_000,
    firstStart: intervals[0][0],
  };
}

function lineKey(run: ProviderRun): string | null {
  if (!run.event || !REPLACEABLE_EVENTS.has(run.event) || !run.head_branch) return null;
  return `${run.path ?? run.name ?? ""}\u0000${run.head_branch}\u0000${run.event}`;
}

export function summarizePipelineSpeed(input: { samples: SpeedSample[]; windowDays: number; defaultBranch: string | null }): PipelineSpeedSummary {
  const { samples, windowDays } = input;
  const measured = new Map<number, NonNullable<ReturnType<typeof measureRun>>>();
  for (const s of samples) {
    const m = measureRun(s);
    if (m) measured.set(s.run.id, m);
  }

  // Runs of the same workflow on the same branch and event, oldest first.
  const lines = new Map<string, ProviderRun[]>();
  for (const { run } of samples) {
    const key = lineKey(run);
    if (key) lines.set(key, [...(lines.get(key) ?? []), run]);
  }
  let supersededRuns = 0, supersededMinutes = 0;
  const cancelCandidates: SupersededCandidate[] = [];
  for (const runs of lines.values()) {
    runs.sort((a, b) => (ms(a.created_at) ?? 0) - (ms(b.created_at) ?? 0) || a.id - b.id);
    runs.forEach((run, i) => {
      const newer = runs.slice(i + 1);
      if (!newer.length) return;
      const m = measured.get(run.id);
      if (m) {
        // Finished, but a newer push had already replaced it before any of its jobs started.
        if (newer.some((n) => (ms(n.created_at) ?? Infinity) < m.firstStart)) { supersededRuns += 1; supersededMinutes += m.runnerMinutes; }
        return;
      }
      if (!ACTIVE.has(run.status ?? "")) return;
      // On the default branch a run already in progress is left to finish (releases may need it).
      if (run.head_branch === input.defaultBranch && !NOT_STARTED.has(run.status ?? "")) return;
      const latest = newer[newer.length - 1];
      cancelCandidates.push({ runId: run.id, runNumber: run.run_number ?? null, workflowName: run.name ?? "Workflow", branch: run.head_branch ?? null, status: run.status ?? "queued", replacedByRunId: latest.id, url: run.html_url ?? null });
    });
  }

  // The same workflow building the exact same commit more than once (e.g. a branch push and its PR).
  const byCommit = new Map<string, number[]>();
  for (const { run } of samples) {
    if (!run.head_sha || !run.event || !REPLACEABLE_EVENTS.has(run.event) || !measured.has(run.id)) continue;
    const key = `${run.path ?? run.name ?? ""}\u0000${run.head_sha}`;
    byCommit.set(key, [...(byCommit.get(key) ?? []), run.id]);
  }
  let repeatRuns = 0, repeatMinutes = 0;
  for (const ids of byCommit.values()) {
    if (ids.length < 2) continue;
    const ordered = ids.map((id) => [id, measured.get(id)!] as const).sort((a, b) => a[1].firstStart - b[1].firstStart);
    for (const [, m] of ordered.slice(1)) { repeatRuns += 1; repeatMinutes += m.runnerMinutes; }
  }

  const all = [...measured.values()];
  const totalWall = all.reduce((s, m) => s + m.toResult, 0);
  const byWorkflow = new Map<string, Array<NonNullable<ReturnType<typeof measureRun>>>>();
  for (const s of samples) {
    const m = measured.get(s.run.id);
    if (m) byWorkflow.set(s.run.name ?? "Workflow", [...(byWorkflow.get(s.run.name ?? "Workflow") ?? []), m]);
  }
  const workflows = [...byWorkflow.entries()].map(([workflowName, ms_]) => ({
    workflowName,
    runs: ms_.length,
    toResultMedian: stat(ms_.map((m) => m.toResult))!.median,
    waitingMedian: stat(ms_.map((m) => m.waiting))!.median,
    runningMedian: stat(ms_.map((m) => m.running))!.median,
  })).sort((a, b) => b.toResultMedian * b.runs - a.toResultMedian * a.runs).slice(0, 6);

  const spanDays = measuredSpanDays(samples);
  const recoverable = supersededMinutes + repeatMinutes;
  return {
    windowDays,
    runsSeen: samples.length,
    runsMeasured: all.length,
    toResult: stat(all.map((m) => m.toResult)),
    waitingToStart: stat(all.map((m) => m.waiting)),
    running: stat(all.map((m) => m.running)),
    waitingShare: totalWall > 0 ? Math.round((all.reduce((s, m) => s + m.waiting, 0) / totalWall) * 100) / 100 : null,
    superseded: { runs: supersededRuns, runnerMinutes: round1(supersededMinutes) },
    repeatBuilds: { runs: repeatRuns, runnerMinutes: round1(repeatMinutes) },
    measuredSpanHours: all.length ? round1(spanDays * 24) : null,
    recoverableRunnerMinutes: round1(recoverable),
    recoverableRunnerMinutesPerDay: round1(recoverable / Math.max(1, spanDays)),
    workflows,
    cancelCandidates: cancelCandidates.slice(0, 50),
  };
}

/** Days covered by the measured runs (oldest created to newest result); 0 without measured runs. */
export function measuredSpanDays(samples: SpeedSample[]): number {
  let first = Infinity, last = -Infinity;
  for (const sample of samples) {
    const m = measureRun(sample);
    const created = ms(sample.run.created_at);
    if (!m || created === null) continue;
    first = Math.min(first, created);
    last = Math.max(last, created + m.toResult * 60_000);
  }
  return last > first ? (last - first) / 86_400_000 : 0;
}

/** Median minutes a V19 approval waited for its decision; null without decided requests. */
export function approvalWait(requests: Array<{ createdAt: Date; decidedAt: Date | null }>): SpeedStat | null {
  return stat(requests.filter((r) => r.decidedAt && r.decidedAt >= r.createdAt).map((r) => (r.decidedAt!.getTime() - r.createdAt.getTime()) / 60_000));
}

/**
 * Automatic cancel: given the run GitHub just reported and the active runs of the same workflow,
 * the older runs on the same branch and event that it replaces. Schedules and manual runs never
 * replace anything, and a default-branch run already in progress is left to finish.
 */
export function autoCancelTargets(input: { trigger: ProviderRun; activeRuns: ProviderRun[]; defaultBranch: string | null }): ProviderRun[] {
  const { trigger } = input;
  const key = lineKey(trigger);
  const at = ms(trigger.created_at);
  if (!key || at === null) return [];
  return input.activeRuns.filter((run) => {
    if (run.id === trigger.id || lineKey(run) !== key || !ACTIVE.has(run.status ?? "")) return false;
    const created = ms(run.created_at);
    if (created === null || created > at || (created === at && run.id > trigger.id)) return false;
    return !(run.head_branch === input.defaultBranch && !NOT_STARTED.has(run.status ?? ""));
  });
}
