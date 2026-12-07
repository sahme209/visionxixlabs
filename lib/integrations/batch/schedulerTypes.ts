/**
 * The one shape every batch scheduler adapter shares (Prefect, Dagster, Argo
 * Workflows, Control-M, Databricks Jobs, Kubernetes CronJobs).
 *
 * Reads never change anything. Writes (run now, pause, resume) are only
 * reachable through `guard`, which the governed route builds from a fresh
 * authority + connection + enrollment check; an adapter built without a guard
 * refuses every write before any network call.
 */
export type NormalizedRunState = "queued" | "running" | "succeeded" | "failed" | "cancelled" | "unknown";
export type SchedulerAction = "trigger" | "pause" | "resume";
export const SCHEDULER_ACTIONS: readonly SchedulerAction[] = ["trigger", "pause", "resume"];

export interface SchedulerJob {
  /** Opaque, adapter-validated id. Safe to place in a URL path once encoded. */
  id: string;
  name: string;
  /** null when the job has no schedule to pause. */
  paused: boolean | null;
  canTrigger: boolean;
  canPause: boolean;
  detail: string | null;
}
export interface SchedulerRun { id: string; state: string; normalized: NormalizedRunState; startedAt: string | null; endedAt: string | null }

export interface SchedulerAdapter {
  listJobs(): Promise<SchedulerJob[]>;
  listRuns(jobId: string): Promise<SchedulerRun[]>;
  trigger(jobId: string): Promise<{ runId: string }>;
  setPaused(jobId: string, paused: boolean): Promise<{ paused: boolean }>;
}

/** Called immediately before every provider write. Throws to refuse. */
export type WriteGuard = () => Promise<void>;

export const JOB_LIMIT = 50;
export const RUN_LIMIT = 25;

export async function guarded(guard: WriteGuard | undefined, prefix: string): Promise<void> {
  if (typeof guard !== "function") throw new Error(`${prefix}_action_authority_unavailable`);
  await guard();
}
