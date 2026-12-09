import { flakyVerdict } from "./ciKernel";

/**
 * Flaky tests across commits: which repositories and steps passed only on a later attempt of the same commit in a
 * window (30 days by default). Pure; the inputs are what the database returns. A flaky pass is exactly what
 * `flakyVerdict` calls flaky (succeeded after a failed or timed-out attempt on that commit); cancelled attempts never
 * count, and a commit that never passed is a failure, not a flake.
 */

export const FLAKY_WINDOW_DAYS = 30;
/** Most retried jobs read for one report; past this the report says it is capped. */
export const FLAKY_READ_LIMIT = 500;
const UNNAMED_STEP = "";

export type FinishedCount = { owner: string; name: string; count: number };
export type RetriedJob = { owner: string; name: string; commitSha: string; status: string; attempt?: number | null; attempts?: unknown; finishedAt: Date | string | null };

export type FlakyStep = { step: string | null; flakyPasses: number; lastAt: string | null; lastCommit: string };
export type FlakyRepo = { repository: string; flakyPasses: number; finishedCommits: number; steps: FlakyStep[] };
export type FlakyReport = { windowDays: number; flakyPasses: number; finishedCommits: number; capped: boolean; repos: FlakyRepo[] };

const repoKey = (owner: string, name: string) => `${owner}/${name}`.toLowerCase();
const iso = (value: Date | string | null): string | null => (value == null ? null : typeof value === "string" ? value : value.toISOString());

export function flakyReport(finished: FinishedCount[], retried: RetriedJob[], options: { windowDays?: number; capped?: boolean } = {}): FlakyReport {
  const repos = new Map<string, { repository: string; flakyPasses: number; finishedCommits: number; steps: Map<string, FlakyStep> }>();
  const repoFor = (owner: string, name: string) => {
    const key = repoKey(owner, name);
    let repo = repos.get(key);
    if (!repo) {
      repo = { repository: `${owner}/${name}`, flakyPasses: 0, finishedCommits: 0, steps: new Map() };
      repos.set(key, repo);
    }
    return repo;
  };
  for (const row of finished) repoFor(row.owner, row.name).finishedCommits += Math.max(0, row.count);
  for (const job of retried) {
    const verdict = flakyVerdict(job);
    if (!verdict) continue;
    const repo = repoFor(job.owner, job.name);
    repo.flakyPasses += 1;
    const stepKey = verdict.failedStep ?? UNNAMED_STEP;
    const at = iso(job.finishedAt);
    const step = repo.steps.get(stepKey);
    if (!step) repo.steps.set(stepKey, { step: verdict.failedStep, flakyPasses: 1, lastAt: at, lastCommit: job.commitSha.slice(0, 7) });
    else {
      step.flakyPasses += 1;
      if (at && (!step.lastAt || at > step.lastAt)) { step.lastAt = at; step.lastCommit = job.commitSha.slice(0, 7); }
    }
  }
  const list: FlakyRepo[] = [...repos.values()]
    .map((repo) => ({
      repository: repo.repository,
      flakyPasses: repo.flakyPasses,
      // A flaky pass is a finished commit too, even if the count query missed it.
      finishedCommits: Math.max(repo.finishedCommits, repo.flakyPasses),
      steps: [...repo.steps.values()].sort((a, b) => b.flakyPasses - a.flakyPasses || (b.lastAt ?? "").localeCompare(a.lastAt ?? "")),
    }))
    .sort((a, b) => b.flakyPasses - a.flakyPasses || a.repository.localeCompare(b.repository));
  return {
    windowDays: options.windowDays ?? FLAKY_WINDOW_DAYS,
    flakyPasses: list.reduce((sum, repo) => sum + repo.flakyPasses, 0),
    finishedCommits: list.reduce((sum, repo) => sum + repo.finishedCommits, 0),
    capped: options.capped ?? false,
    repos: list,
  };
}

const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
const stepName = (step: string | null) => (step ? `“${step}”` : "a step V19 Runner couldn't name");

/** One plain line for a repository: "3 of 41 tested commits passed only on a later attempt in the last 30 days. Most often “npm test” (twice)." */
export function flakyRepoLine(repo: FlakyRepo, windowDays: number = FLAKY_WINDOW_DAYS): string {
  if (repo.flakyPasses === 0) return `No flaky passes in ${repo.finishedCommits} tested commit${repo.finishedCommits === 1 ? "" : "s"} in the last ${windowDays} days.`;
  const top = repo.steps[0];
  const lead = `${repo.flakyPasses} of ${repo.finishedCommits} tested commit${repo.finishedCommits === 1 ? "" : "s"} passed only on a later attempt in the last ${windowDays} days.`;
  return top ? `${lead} Most often ${stepName(top.step)} (${times(top.flakyPasses)}).` : lead;
}

/** How often one step of one repository flaked in the window, or null when it never did. */
export function stepFlakes(report: FlakyReport, repository: string, step: string | null): number {
  const repo = report.repos.find((r) => r.repository.toLowerCase() === repository.toLowerCase());
  if (!repo || !step) return 0;
  return repo.steps.find((s) => s.step === step)?.flakyPasses ?? 0;
}

/**
 * The line a person reads under one test result about its step's history: a failure in a step that has flaked
 * before may pass on another try (but that is not a fix); a flaky pass in a step that keeps flaking needs fixing.
 * null when the step never flaked in the window, or the job isn't a failure or a flaky pass.
 */
export function stepHistoryLine(input: { status: string; flaky: boolean; step: string | null; flakes: number; windowDays?: number }): string | null {
  const days = input.windowDays ?? FLAKY_WINDOW_DAYS;
  if (!input.step) return null;
  const failed = input.status === "failed" || input.status === "timed_out";
  if (failed && input.flakes > 0) return `“${input.step}” has flaked ${times(input.flakes)} in this repository in the last ${days} days (failed, then passed on the same commit). Another try may pass, but it won't fix the test.`;
  // A flaky pass counts itself, so "again" needs at least one more.
  if (input.status === "succeeded" && input.flaky && input.flakes > 1) return `“${input.step}” has now flaked ${times(input.flakes)} in this repository in the last ${days} days. It is worth fixing before it blocks a release.`;
  return null;
}
