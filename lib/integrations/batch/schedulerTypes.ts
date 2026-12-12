/**
 * The one shape every batch scheduler adapter shares (Prefect, Dagster, Argo
 * Workflows, Control-M, Databricks Jobs, Kubernetes CronJobs).
 *
 * Reads never change anything. Writes (run now, pause, resume, stop a run) are only
 * reachable through `guard`, which the governed route builds from a fresh
 * authority + connection + enrollment check; an adapter built without a guard
 * refuses every write before any network call.
 */
export type NormalizedRunState = "queued" | "running" | "succeeded" | "failed" | "cancelled" | "unknown";
export type SchedulerAction = "trigger" | "pause" | "resume" | "cancel";
export const SCHEDULER_ACTIONS: readonly SchedulerAction[] = ["trigger", "pause", "resume", "cancel"];

export interface SchedulerJob {
  /** Opaque, adapter-validated id. Safe to place in a URL path once encoded. */
  id: string;
  name: string;
  /** null when the job has no schedule to pause. */
  paused: boolean | null;
  canTrigger: boolean;
  canPause: boolean;
  detail: string | null;
  /**
   * The newest run V19 saw for this job in one recent-runs read made with the
   * job list. `null` = no run in that recent window; absent = the recent runs
   * couldn't be read, so nothing is claimed.
   */
  lastRun?: SchedulerRun | null;
}
export interface SchedulerRun { id: string; state: string; normalized: NormalizedRunState; startedAt: string | null; endedAt: string | null }

export interface SchedulerAdapter {
  listJobs(): Promise<SchedulerJob[]>;
  listRuns(jobId: string): Promise<SchedulerRun[]>;
  trigger(jobId: string): Promise<{ runId: string }>;
  setPaused(jobId: string, paused: boolean): Promise<{ paused: boolean }>;
  /**
   * Asks the scheduler to stop one queued or running run of this job. The run
   * must be one `listRuns(jobId)` returns and not finished; anything else is
   * refused before the guard and before any write. `stopping: true` means the
   * scheduler accepted the request; the run may take a moment to end.
   */
  cancel(jobId: string, runId: string): Promise<{ runId: string; stopping: true }>;
}

/** Called immediately before every provider write. Throws to refuse. */
export type WriteGuard = () => Promise<void>;

export const JOB_LIMIT = 50;
/** How many recent runs (across all jobs) one latest-run read asks for. */
export const RECENT_RUN_LIMIT = 200;

/** Newest first; a run that hasn't started yet counts as the newest. */
export const newestFirst = (a: SchedulerRun, b: SchedulerRun) => (b.startedAt ?? "\uffff").localeCompare(a.startedAt ?? "\uffff");

/**
 * Adds each job's latest run from ONE extra read. `read` returns recent runs
 * newest first, each tagged with the job it belongs to. If that read fails the
 * jobs come back unchanged (no `lastRun`), so a slow or refused runs endpoint
 * never hides the job list and never shows a made-up state.
 */
export async function withLatestRuns(jobs: SchedulerJob[], read: () => Promise<Array<{ jobId: string; run: SchedulerRun }>>): Promise<SchedulerJob[]> {
  if (jobs.length === 0) return jobs;
  let recent: Array<{ jobId: string; run: SchedulerRun }>;
  try { recent = await read(); } catch { return jobs; }
  const latest = new Map<string, SchedulerRun>();
  for (const { jobId, run } of recent) if (!latest.has(jobId)) latest.set(jobId, run);
  return jobs.map((j) => ({ ...j, lastRun: latest.get(j.id) ?? null }));
}
export const RUN_LIMIT = 25;

/** A run V19 may ask to stop: one of this job's own runs that hasn't finished. */
export const STOPPABLE: ReadonlySet<NormalizedRunState> = new Set(["queued", "running"]);
export async function stoppableRun(adapter: Pick<SchedulerAdapter, "listRuns">, jobId: string, runId: string, prefix: string): Promise<SchedulerRun> {
  const run = (await adapter.listRuns(jobId)).find((r) => r.id === runId);
  if (!run) throw new Error(`${prefix}_run_not_found`);
  if (!STOPPABLE.has(run.normalized)) throw new Error(`${prefix}_run_not_running`);
  return run;
}

export async function guarded(guard: WriteGuard | undefined, prefix: string): Promise<void> {
  if (typeof guard !== "function") throw new Error(`${prefix}_action_authority_unavailable`);
  await guard();
}
