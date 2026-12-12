/**
 * Scheduler watch: V19 keeps looking at a connected batch scheduler (Prefect, Dagster, Argo Workflows, Control-M,
 * Databricks Jobs, Kubernetes CronJobs) when nobody has the app open. A job whose latest run failed opens one
 * deployment incident (id `schinc_…`, derived from the run), so it shows on Tickets and V19 On-call pages whoever is
 * on call by the workspace's escalation policy. It resolves itself when the job's latest run is a success. Off unless
 * the owner or admin who connected the scheduler ticked "Page On-call when a job fails". Pure rules; IO in
 * schedulerWatchServer.ts. Nothing here runs, pauses or changes a job.
 */
import { createHash } from "node:crypto";
import type { SchedulerJob, SchedulerRun } from "./schedulerTypes";

export const SCHEDULER_INCIDENT_PREFIX = "schinc_";
/** Shown as the reporter: no person reported these. */
export const SCHEDULER_REPORTER = "v19_scheduler_watch";
/** A failure older than this was there before V19 looked (or before the watch was switched on) and never pages. */
export const SCHEDULER_PAGE_WINDOW_MS = 6 * 3_600_000;
/** One sweep never opens more than this many incidents for one scheduler, so a scheduler-wide outage isn't a page storm. */
export const SCHEDULER_PAGE_CAP = 5;

export interface SchedulerPage { id: string; jobRef: string; runId: string; title: string; summary: string }

/** What an incident stores as its subject: the scheduler and the job, never a V19 release. */
export const schedulerJobRef = (provider: string, jobId: string) => `${provider}:${jobId}`.slice(0, 320);

/** Stable per run, so one failed run never opens two incidents however often the sweep sees it. */
export function schedulerIncidentId(organizationId: string, provider: string, jobId: string, runId: string): string {
  return `${SCHEDULER_INCIDENT_PREFIX}${createHash("sha256").update(JSON.stringify([organizationId, provider, jobId, runId])).digest("hex").slice(0, 32)}`;
}

const ZONED = /(Z|[+-]\d{2}:?\d{2})$/;
/**
 * When the run ended (or started), if the scheduler said so with a time zone. Control-M reports times without one;
 * those read as null and the run counts as recent, since the per-run id already stops a second page.
 */
export function runMoment(run: Pick<SchedulerRun, "startedAt" | "endedAt">): number | null {
  const iso = run.endedAt ?? run.startedAt;
  if (!iso || !ZONED.test(iso)) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

export function failedRecently(run: SchedulerRun | null | undefined, now: Date): run is SchedulerRun {
  if (!run || run.normalized !== "failed") return false;
  const t = runMoment(run);
  return t === null || now.getTime() - t <= SCHEDULER_PAGE_WINDOW_MS;
}

export function describeSchedulerPage(label: string, job: Pick<SchedulerJob, "name" | "detail">, run: SchedulerRun): { title: string; summary: string } {
  const title = `${label} job ${job.name} failed`.slice(0, 240);
  const t = runMoment(run);
  const parts = [`Run ${run.id} ended as ${run.state || "failed"}${t === null ? "" : ` at ${new Date(t).toISOString()}`}.`];
  parts.push(`V19 saw this on its own check of ${label} and resolves this incident when the job's latest run succeeds.`);
  parts.push("Open Batches → Other schedulers to read its runs or run it again.");
  return { title, summary: parts.join(" ").slice(0, 600) };
}

/**
 * What to open and resolve for ONE scheduler of one workspace, from one job-list read.
 * - opens: a job whose latest run failed recently and has no open incident already (a job that keeps failing is one
 *   incident, not one per run);
 * - resolves: an open incident whose job's latest run is now a success. A job that is missing from the list, whose
 *   run state couldn't be read, or that is running again is left alone: never resolved on a guess.
 */
export function planSchedulerPages(input: {
  organizationId: string;
  provider: string;
  label: string;
  jobs: readonly SchedulerJob[];
  /** Open schinc_ incidents of this workspace (any scheduler); only this scheduler's are considered. */
  open: ReadonlyArray<{ id: string; releaseId: string }>;
  now: Date;
}): { open: SchedulerPage[]; resolve: string[]; held: number } {
  const mine = input.open.filter((o) => o.releaseId.startsWith(`${input.provider}:`));
  const openRefs = new Set(mine.map((o) => o.releaseId));
  const byRef = new Map(input.jobs.map((j) => [schedulerJobRef(input.provider, j.id), j]));
  const pages: SchedulerPage[] = [];
  let held = 0;
  for (const [jobRef, job] of byRef) {
    if (!failedRecently(job.lastRun, input.now) || openRefs.has(jobRef)) continue;
    if (pages.length >= SCHEDULER_PAGE_CAP) { held++; continue; }
    pages.push({ id: schedulerIncidentId(input.organizationId, input.provider, job.id, job.lastRun.id), jobRef, runId: job.lastRun.id, ...describeSchedulerPage(input.label, job, job.lastRun) });
  }
  const resolve = mine.filter((o) => byRef.get(o.releaseId)?.lastRun?.normalized === "succeeded").map((o) => o.id);
  return { open: pages, resolve, held };
}
