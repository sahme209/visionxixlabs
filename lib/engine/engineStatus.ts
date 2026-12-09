/**
 * Decides, for each scheduled background job, whether it is healthy and what to say about it.
 * Pure: the server reads the runs, this decides. Urgent states sort first.
 */

import { cadenceOf, describeSchedule, nextRun, parseCronSchedule, previousRun, type Cadence } from "./engineSchedule";

export interface EngineRun {
  startedAt: Date;
  finishedAt: Date | null;
  outcome: "running" | "ok" | "failed";
  durationMs: number | null;
  note: string | null;
}

export type EngineJobState =
  | "failing"     // the last finished run failed
  | "timed_out"   // a run started and never finished: it ran out of time or the server stopped
  | "late"        // a scheduled time passed with no run
  | "slowing"     // still succeeding, but the last run took several times its usual time
  | "not_wired"   // the schedule can't reach the job at all
  | "never_ran"   // no run recorded yet (new job, or recording just started)
  | "idle"        // runs on time but its last run said it did nothing: switched off or not set up
  | "running"
  | "healthy";

export const STATE_ORDER: readonly EngineJobState[] = ["failing", "timed_out", "late", "slowing", "not_wired", "never_ran", "idle", "running", "healthy"];
export const URGENT: ReadonlySet<EngineJobState> = new Set(["failing", "timed_out", "late", "slowing", "not_wired"]);

export interface EngineJobView {
  path: string;
  name: string;
  schedule: string;
  scheduleText: string;
  cadence: Cadence;
  state: EngineJobState;
  /** One plain sentence: what is going on. */
  headline: string;
  /** For urgent states: what to do about it. */
  nextStep: string | null;
  lastRunAt: string | null;
  nextRunAt: string | null;
  typicalMs: number | null;
  /** Newest first, at most 12, for the run strip. */
  recent: Array<{ at: string; outcome: EngineRun["outcome"] | "timed_out"; durationMs: number | null; note: string | null }>;
  failuresInARow: number;
  /** For stuck jobs, what the ops watchdog is doing about it by itself (see engineRecovery.ts). */
  recovery?: string | null;
}

/**
 * A run that worked but did nothing (the job reported `ran: false` or `skipped: "<why>"`) is stored as ok with
 * this prefix on its note, so the Engine page can tell "healthy" from "switched off or not set up".
 */
export const IDLE_NOTE_PREFIX = "Idle: ";

export function isIdleNote(note: string | null): boolean {
  return typeof note === "string" && note.startsWith(IDLE_NOTE_PREFIX);
}

/** A run still "running" after this long will never finish: routes stop at 300 s. */
export const RUN_STALE_MS = 6 * 60_000;
/** Vercel starts scheduled jobs within a few minutes of the hour mark; allow for that before calling one late. */
export const LATE_GRACE_MS = 10 * 60_000;

/** "/api/cron/webhook-queue" → "Webhook queue". */
export function jobName(path: string): string {
  const leaf = path.replace(/\/+$/, "").split("/").filter(Boolean).slice(path.startsWith("/api/cron/") ? -1 : -2).join(" ");
  const words = leaf.replace(/[-_]+/g, " ").replace(/\bcron\b/gi, "").replace(/\s+/g, " ").trim();
  const text = words.replace(/\bv19\b/gi, "V19").replace(/\bai\b/gi, "AI").replace(/\bagi\b/gi, "AGI").replace(/\btick\b/gi, "").replace(/\s+/g, " ").trim();
  return text ? text[0].toUpperCase() + text.slice(1) : path;
}

function ago(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

function clock(d: Date): string {
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
}

/** A run counts as slowing when it took at least this many times the usual time ... */
export const SLOWING_FACTOR = 3;
/** ... and at least this long, so a 1 s job taking 4 s is not flagged. */
export const SLOWING_MIN_MS = 15_000;
/** Earlier good runs needed before "usual" means anything. */
const SLOWING_MIN_HISTORY = 3;

function seconds(ms: number): string {
  return ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

export function engineJobView(job: { path: string; schedule: string; notWired?: string }, runsNewestFirst: EngineRun[], now: Date): EngineJobView {
  const parsed = parseCronSchedule(job.schedule);
  const runs = runsNewestFirst.slice(0, 12);
  const isStale = (r: EngineRun) => r.outcome === "running" && now.getTime() - r.startedAt.getTime() > RUN_STALE_MS;
  const recent = runs.map((r) => ({ at: r.startedAt.toISOString(), outcome: isStale(r) ? ("timed_out" as const) : r.outcome, durationMs: r.durationMs, note: r.note }));
  const finished = runs.filter((r) => r.outcome !== "running");
  let failuresInARow = 0;
  for (const r of runs) {
    if (r.outcome === "failed" || isStale(r)) failuresInARow++;
    else if (r.outcome === "ok") break;
  }
  const last = runs[0] ?? null;
  const base = {
    path: job.path,
    name: jobName(job.path),
    schedule: job.schedule,
    scheduleText: parsed ? describeSchedule(parsed) : job.schedule,
    cadence: parsed ? cadenceOf(parsed) : ("weekly_or_less" as Cadence),
    lastRunAt: last ? last.startedAt.toISOString() : null,
    nextRunAt: parsed ? nextRun(parsed, now)?.toISOString() ?? null : null,
    typicalMs: median(finished.filter((r) => r.outcome === "ok" && r.durationMs !== null).map((r) => r.durationMs as number)),
    recent,
    failuresInARow,
  };
  const view = (state: EngineJobState, headline: string, nextStep: string | null): EngineJobView => ({ ...base, state, headline, nextStep });

  if (job.notWired) return view("not_wired", job.notWired, "Make the route answer the scheduler's GET request, or take it off the schedule.");
  if (last && isStale(last)) {
    return view("timed_out", `Started at ${clock(last.startedAt)} and never finished, so it most likely ran out of time.`, "Open the job's logs for that time. If it is slow, give it a time budget so it stops cleanly and resumes next run.");
  }
  const lastFinished = finished[0] ?? null;
  if (lastFinished?.outcome === "failed") {
    const why = lastFinished.note ? ` (${lastFinished.note})` : "";
    const streak = failuresInARow > 1 ? `The last ${failuresInARow} runs failed` : "The last run failed";
    return view("failing", `${streak}${why}.`, "Open the job's logs. It runs again on schedule, so a fix ships the next good run.");
  }
  if (parsed) {
    const due = previousRun(parsed, new Date(now.getTime() - LATE_GRACE_MS));
    if (due && last && last.startedAt.getTime() < due.getTime() - 60_000) {
      return view("late", `Should have run at ${clock(due)}; last ran ${ago(now.getTime() - last.startedAt.getTime())}.`, "Check the scheduler in Vercel (Settings, Cron Jobs) and the deployment that is live.");
    }
  }
  if (!last) return view("never_ran", "No run recorded yet.", null);
  if (last.outcome === "ok" && last.durationMs !== null && last.durationMs >= SLOWING_MIN_MS) {
    const earlier = median(finished.slice(1).filter((r) => r.outcome === "ok" && r.durationMs !== null).map((r) => r.durationMs as number));
    const earlierCount = finished.slice(1).filter((r) => r.outcome === "ok" && r.durationMs !== null).length;
    if (earlier !== null && earlierCount >= SLOWING_MIN_HISTORY && earlier > 0 && last.durationMs >= earlier * SLOWING_FACTOR) {
      return view(
        "slowing",
        `The last run worked but took ${seconds(last.durationMs)}, about ${Math.round(last.durationMs / earlier)} times its usual ${seconds(earlier)}.`,
        "See what it is working through. If the backlog keeps growing, it will reach its time limit; give it a time budget so it stops cleanly and carries on next run.",
      );
    }
  }
  if (last.outcome === "ok" && isIdleNote(last.note)) {
    const why = (last.note as string).slice(IDLE_NOTE_PREFIX.length).trim();
    return view(
      "idle",
      `Runs on schedule but did nothing last time${why ? `: ${why}` : "."}${why && !/[.!?]$/.test(why) ? "." : ""}`,
      "If this job should be working, switch it on or finish its setup; otherwise take it off the schedule.",
    );
  }
  if (last.outcome === "running") return view("running", `Running now, started ${ago(now.getTime() - last.startedAt.getTime())}.`, null);
  return view("healthy", `Ran ${ago(now.getTime() - last.startedAt.getTime())}${last.durationMs !== null ? ` in ${last.durationMs < 1000 ? `${last.durationMs} ms` : `${(last.durationMs / 1000).toFixed(1)} s`}` : ""}.`, null);
}

/** Urgent first, then by name. */
export function sortEngineJobs(jobs: EngineJobView[]): EngineJobView[] {
  return [...jobs].sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) || a.name.localeCompare(b.name));
}

/** The one line at the top of the page. */
export function engineVerdict(jobs: EngineJobView[]): { tone: "good" | "attention" | "failure"; text: string } {
  const urgent = jobs.filter((j) => URGENT.has(j.state));
  const failing = urgent.filter((j) => j.state === "failing" || j.state === "timed_out").length;
  if (urgent.length === 0) {
    const waiting = jobs.filter((j) => j.state === "never_ran").length;
    const idle = jobs.filter((j) => j.state === "idle").length;
    const idleText = idle ? ` ${idle} ${idle === 1 ? "runs but is" : "run but are"} switched off or not set up.` : "";
    if (waiting) return { tone: "good", text: `Every job that has run is on time.${idleText} ${waiting} ${waiting === 1 ? "has" : "have"} not run since recording started.` };
    if (idle) return { tone: "good", text: `All ${jobs.length} jobs are running on time.${idleText}` };
    return { tone: "good", text: jobs.length === 1 ? "The job is running on time." : `All ${jobs.length} jobs are running on time.` };
  }
  return { tone: failing ? "failure" : "attention", text: `${urgent.length} ${urgent.length === 1 ? "job" : "jobs"} of ${jobs.length} ${urgent.length === 1 ? "needs" : "need"} you.` };
}

/** The element id the Engine page gives each job, so other pages can link straight to it. */
export function engineJobAnchor(path: string): string {
  return `job-${path.replace(/^\/+/, "").replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
}

/** How many engine jobs are named one by one on the operations page before the rest are summed up. */
export const ENGINE_ATTENTION_NAMED = 3;

/**
 * Lines for the operations page's "Needs attention" list: jobs that failed, ran out of time, are late or are slowing down,
 * worst first, each linking to the Engine page. Jobs that are knowingly not wired stay on the Engine page
 * only, since they are a known, standing fact rather than something that just went wrong.
 */
export function engineAttention(
  overview: { jobs: EngineJobView[]; recorded: boolean } | null,
): Array<{ tone: "failure" | "attention"; area: "engine"; text: string; href: string }> {
  const href = "/founder/engine";
  if (!overview) return [];
  if (!overview.recorded) return [{ tone: "attention", area: "engine", text: "Scheduled job runs could not be read, so V19 cannot tell whether jobs are running. The run table may still need its migration.", href }];
  const broken = sortEngineJobs(overview.jobs.filter((j) => URGENT.has(j.state) && j.state !== "not_wired"));
  const named = broken.slice(0, ENGINE_ATTENTION_NAMED).map((j) => ({
    tone: j.state === "failing" || j.state === "timed_out" ? ("failure" as const) : ("attention" as const),
    area: "engine" as const,
    text: `${j.name}: ${j.headline}`,
    href: `${href}#${engineJobAnchor(j.path)}`,
  }));
  const rest = broken.length - named.length;
  if (rest > 0) named.push({ tone: broken.slice(ENGINE_ATTENTION_NAMED).some((j) => j.state === "failing" || j.state === "timed_out") ? "failure" : "attention", area: "engine", text: `${rest} more scheduled ${rest === 1 ? "job needs" : "jobs need"} you.`, href });
  return named;
}

/** Failures in a row before the founder gets an email: one failed run is often a blip the next run fixes. */
export const ENGINE_ALERT_FAILURES = 2;

/**
 * Jobs worth an email: failing or out of time at least twice in a row, or late (the scheduler itself
 * may have stopped). Slowing and not-wired jobs stay on the pages only.
 */
export function engineAlertJobs(jobs: EngineJobView[]): EngineJobView[] {
  return sortEngineJobs(jobs.filter((j) => ((j.state === "failing" || j.state === "timed_out") && j.failuresInARow >= ENGINE_ALERT_FAILURES) || j.state === "late"));
}

/**
 * One email for every job that newly needs the founder, worst first, each with what V19 already
 * tried (`notes`, by path) and what to do next.
 */
export function composeEngineAlert(jobs: EngineJobView[], engineUrl: string, notes: ReadonlyMap<string, string> = new Map()): { subject: string; text: string } {
  const subject = jobs.length === 1 ? `[V19 engine] ${jobs[0].name} needs you` : `[V19 engine] ${jobs.length} scheduled jobs need you`;
  const lines = jobs.map((j) => {
    const tried = notes.get(j.path);
    return `- ${j.name} (${j.path}): ${j.headline}${tried ? `\n  ${tried}` : ""}${j.nextStep ? `\n  Next: ${j.nextStep}` : ""}`;
  });
  const text = [
    `The ops watchdog checked V19's scheduled jobs. It re-runs the ones that are safe to repeat by itself; these still need a person.`,
    "",
    ...lines,
    "",
    `Each job keeps running on its schedule. You'll get at most one email a day per job. Engine page: ${engineUrl}`,
  ].join("\n");
  return { subject, text };
}
