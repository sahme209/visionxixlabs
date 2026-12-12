import { formatDuration } from "./ciKernel";

/**
 * Test steps that got slower. Pure; the inputs are passed test jobs as the database returns them. Only steps that
 * succeeded are measured (a failed step stops early, so its time says nothing), and only passed jobs are read, so a
 * broken run never moves a baseline. Two questions:
 *  - trend: is a step slower in the newest passing runs of a repository than in the ones before? (`slowStepReport`)
 *  - this run: did a step take clearly longer here than it usually does in this repository? (`unusualSteps`)
 * Medians, not means, so one stalled run doesn't raise the alarm. Too little history is "not known", never "fine".
 */

export const STEP_TREND_WINDOW_DAYS = 30;
/** Most passed jobs read for one report; past this the report says it is capped. */
export const STEP_TREND_READ_LIMIT = 400;
/** The newest passing runs compared with the ones before them. */
export const STEP_TREND_RECENT_RUNS = 5;
/** Runs before the recent ones that make the baseline: at least this many, at most STEP_TREND_BASELINE_MAX. */
export const STEP_TREND_BASELINE_MIN = 5;
export const STEP_TREND_BASELINE_MAX = 20;
/** Slower means both: this many times the baseline, and at least this much longer. */
export const STEP_TREND_RATIO = 1.25;
export const STEP_TREND_MIN_ADDED_MS = 10_000;
/** One run against the usual time needs a wider margin, since single runs vary more than medians. */
export const STEP_UNUSUAL_RATIO = 1.5;

export type TrendJob = { owner: string; name: string; commitSha: string; finishedAt: Date | string | null; steps: unknown };
export type SlowStep = { repository: string; step: string; usualMs: number; recentMs: number; addedMs: number; ratio: number; sinceCommit: string; runs: number };
export type SlowStepReport = { windowDays: number; capped: boolean; measuredSteps: number; steps: SlowStep[] };
export type UnusualStep = { step: string; durationMs: number; usualMs: number; line: string };

type Sample = { at: string; commit: string; ms: number };

const repoKey = (owner: string, name: string) => `${owner}/${name}`.toLowerCase();
const iso = (value: Date | string | null): string => (value == null ? "" : typeof value === "string" ? value : value.toISOString());

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

/** The succeeded steps of one job with a reported time. A step name repeated in one pipeline is measured once (the first). */
function succeededSteps(steps: unknown): Array<{ name: string; ms: number }> {
  if (!Array.isArray(steps)) return [];
  const seen = new Set<string>();
  const out: Array<{ name: string; ms: number }> = [];
  for (const raw of steps) {
    const step = raw as { name?: unknown; status?: unknown; durationMs?: unknown } | null;
    if (!step || step.status !== "succeeded" || typeof step.name !== "string" || typeof step.durationMs !== "number" || !Number.isFinite(step.durationMs) || step.durationMs < 0) continue;
    if (seen.has(step.name)) continue;
    seen.add(step.name);
    out.push({ name: step.name, ms: step.durationMs });
  }
  return out;
}

/** Every measured step's samples, oldest first, by repository then step name. */
function samplesByStep(jobs: TrendJob[]): Map<string, { repository: string; steps: Map<string, Sample[]> }> {
  const repos = new Map<string, { repository: string; steps: Map<string, Sample[]> }>();
  const ordered = [...jobs].filter((job) => job.finishedAt).sort((a, b) => iso(a.finishedAt).localeCompare(iso(b.finishedAt)));
  for (const job of ordered) {
    const key = repoKey(job.owner, job.name);
    let repo = repos.get(key);
    if (!repo) { repo = { repository: `${job.owner}/${job.name}`, steps: new Map() }; repos.set(key, repo); }
    for (const step of succeededSteps(job.steps)) {
      const list = repo.steps.get(step.name) ?? [];
      list.push({ at: iso(job.finishedAt), commit: job.commitSha.slice(0, 7), ms: step.ms });
      repo.steps.set(step.name, list);
    }
  }
  return repos;
}

const isSlower = (ms: number, usualMs: number, ratio: number) => ms >= usualMs * ratio && ms - usualMs >= STEP_TREND_MIN_ADDED_MS;

/** Steps whose newest passing runs are clearly slower than the runs before them, biggest added time first. */
export function slowStepReport(jobs: TrendJob[], options: { windowDays?: number; capped?: boolean } = {}): SlowStepReport {
  const steps: SlowStep[] = [];
  let measured = 0;
  for (const repo of samplesByStep(jobs).values()) {
    for (const [step, samples] of repo.steps) {
      if (samples.length < STEP_TREND_RECENT_RUNS + STEP_TREND_BASELINE_MIN) continue;
      measured += 1;
      const recent = samples.slice(-STEP_TREND_RECENT_RUNS);
      const before = samples.slice(0, -STEP_TREND_RECENT_RUNS).slice(-STEP_TREND_BASELINE_MAX);
      const usualMs = median(before.map((s) => s.ms))!;
      const recentMs = median(recent.map((s) => s.ms))!;
      if (!isSlower(recentMs, usualMs, STEP_TREND_RATIO)) continue;
      steps.push({ repository: repo.repository, step, usualMs, recentMs, addedMs: recentMs - usualMs, ratio: Math.round((recentMs / Math.max(usualMs, 1)) * 100) / 100, sinceCommit: recent[0]!.commit, runs: samples.length });
    }
  }
  steps.sort((a, b) => b.addedMs - a.addedMs || a.repository.localeCompare(b.repository) || a.step.localeCompare(b.step));
  return { windowDays: options.windowDays ?? STEP_TREND_WINDOW_DAYS, capped: options.capped ?? false, measuredSteps: measured, steps };
}

/** "“Test” now takes 4m 10s, up from 2m 50s (median of the last 5 passing runs against the 20 before)." */
export function slowStepLine(step: SlowStep): string {
  const before = Math.min(step.runs - STEP_TREND_RECENT_RUNS, STEP_TREND_BASELINE_MAX);
  return `“${step.step}” now takes ${formatDuration(step.recentMs)}, up from ${formatDuration(step.usualMs)} (median of the last ${STEP_TREND_RECENT_RUNS} passing runs against the ${before} before).`;
}

/**
 * Steps of one job that took clearly longer than they usually do in its repository. `history` is that repository's
 * passed jobs; the job's own commit is left out so a run is never compared with itself. Steps with fewer than
 * STEP_TREND_BASELINE_MIN earlier passing runs are not judged.
 */
export function unusualSteps(job: { owner: string; name: string; commitSha: string; steps: unknown }, history: TrendJob[]): UnusualStep[] {
  const others = history.filter((h) => repoKey(h.owner, h.name) === repoKey(job.owner, job.name) && h.commitSha !== job.commitSha);
  const repo = samplesByStep(others).get(repoKey(job.owner, job.name));
  if (!repo) return [];
  const out: UnusualStep[] = [];
  for (const step of succeededSteps(job.steps)) {
    const samples = (repo.steps.get(step.name) ?? []).slice(-STEP_TREND_BASELINE_MAX);
    if (samples.length < STEP_TREND_BASELINE_MIN) continue;
    const usualMs = median(samples.map((s) => s.ms))!;
    if (!isSlower(step.ms, usualMs, STEP_UNUSUAL_RATIO)) continue;
    out.push({ step: step.name, durationMs: step.ms, usualMs, line: `“${step.name}” took ${formatDuration(step.ms)} here. It usually takes ${formatDuration(usualMs)} in this repository (median of the last ${samples.length} passing runs).` });
  }
  return out.sort((a, b) => (b.durationMs - b.usualMs) - (a.durationMs - a.usualMs));
}
