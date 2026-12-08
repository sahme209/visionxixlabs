/**
 * Decides which stuck scheduled jobs the ops watchdog re-runs by itself before anyone is told.
 * Pure: the server reads runs and past attempts, this decides.
 *
 * Only jobs on RECOVERY_SAFE are re-run: each one either claims its own work (so a second run can't
 * do the same item twice) or recomputes state that is the same however often it runs. Jobs that send
 * customer email, post, spend AI or move money are never re-run here; they go straight to a person.
 */
import type { EngineJobView } from "./engineStatus";

/** Audit actions: a re-run is recorded before it starts, and its answer after. */
export const ENGINE_RECOVERY_ACTION = "ops_engine_recovery";
export const ENGINE_RECOVERY_RESULT_ACTION = "ops_engine_recovery_result";

export const RECOVERY_SAFE: ReadonlySet<string> = new Set([
  "/api/cron/webhook-queue",              // claims each delivery
  "/api/notifications/cron-drain-retries", // claims pending→sending
  "/api/cron/expire-approvals",           // status-guarded sweep
  "/api/cron/seal-audit",                 // seals only new events into the chain
  "/api/cron/rebuild-usage-summary",      // rebuilds the month from usage events
  "/api/cron/status-sample",              // one sample per run, incidents opened once
  "/api/cron/preview-expiry-tick",        // closes expired previews once
  "/api/cron/pipeline-watchdog",          // fails stuck stages, never re-runs them
  "/api/cron/scheduled-scan-watchdog",    // notifications deduped per schedule and day
  "/api/cron/certificate-check",          // announces only changes of state
  "/api/cron/audit-stream",               // cursored, sends only what's new
  "/api/cron/live-truth",                 // readings; mismatch recorded once per release
]);

/**
 * Where the watchdog calls its own jobs: the configured app address when it is https, else the
 * project's production domain that Vercel sets on every deployment. Null when neither is known.
 */
export function engineBaseUrl(env: { APP_URL?: string; NEXTAUTH_URL?: string; NEXT_PUBLIC_APP_URL?: string; VERCEL_PROJECT_PRODUCTION_URL?: string }): string | null {
  for (const v of [env.APP_URL, env.NEXTAUTH_URL, env.NEXT_PUBLIC_APP_URL]) {
    const u = v?.trim();
    if (u) return /^https:\/\//.test(u) ? u.replace(/\/+$/, "") : null;
  }
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  return host && /^[a-z0-9.-]+$/i.test(host) ? `https://${host}` : null;
}

/** Whether this server can call its own jobs: it needs the cron secret and an https app address. */
export function rerunConfigured(cronSecret: string | undefined, appUrl: string): boolean {
  return Boolean(cronSecret?.trim()) && /^https:\/\//.test(appUrl.trim());
}

/** Re-runs of one job before a person is told (counted since its last good run, within a day). */
export const RECOVERY_MAX_TRIES = 3;
/** Wait after try n before try n+1: 1 h, then 2 h. The first try goes at once. */
export const RECOVERY_BACKOFF_MS = [60 * 60_000, 2 * 60 * 60_000] as const;
/** Re-runs started in one watchdog pass, so the pass stays well inside its own time limit. */
export const RECOVERY_MAX_PER_PASS = 4;
const DAY_MS = 24 * 60 * 60_000;

export type RecoveryAction = "retry" | "wait" | "gave_up" | "not_safe";

export interface RecoveryDecision {
  job: EngineJobView;
  action: RecoveryAction;
  /** Re-runs already tried since the job last worked. */
  tries: number;
  /** For "wait": when the next re-run is allowed. */
  nextAt: string | null;
}

/** Jobs the watchdog looks at: the last run failed or never finished, or a scheduled run didn't happen. */
export function needsRecovery(job: EngineJobView): boolean {
  return job.state === "failing" || job.state === "timed_out" || job.state === "late";
}

/**
 * One decision per stuck job. `attempts` holds this job's past re-run times (any order); only those
 * after its last good run and within the last day count, so a job that recovered starts fresh.
 */
export function planEngineRecovery(
  jobs: EngineJobView[],
  attempts: ReadonlyMap<string, readonly Date[]>,
  now: Date,
  safe: ReadonlySet<string> = RECOVERY_SAFE,
): RecoveryDecision[] {
  const out: RecoveryDecision[] = [];
  let started = 0;
  for (const job of jobs) {
    if (!needsRecovery(job)) continue;
    if (!safe.has(job.path)) { out.push({ job, action: "not_safe", tries: 0, nextAt: null }); continue; }
    const lastOk = job.recent.find((r) => r.outcome === "ok")?.at;
    const floor = Math.max(now.getTime() - DAY_MS, lastOk ? Date.parse(lastOk) : 0);
    const tries = (attempts.get(job.path) ?? []).map((d) => d.getTime()).filter((t) => t > floor).sort((a, b) => b - a);
    if (tries.length >= RECOVERY_MAX_TRIES) { out.push({ job, action: "gave_up", tries: tries.length, nextAt: null }); continue; }
    const due = tries.length === 0 ? now.getTime() : tries[0] + RECOVERY_BACKOFF_MS[Math.min(tries.length - 1, RECOVERY_BACKOFF_MS.length - 1)];
    if (due > now.getTime() || started >= RECOVERY_MAX_PER_PASS) {
      out.push({ job, action: "wait", tries: tries.length, nextAt: new Date(Math.max(due, now.getTime())).toISOString() });
      continue;
    }
    started++;
    out.push({ job, action: "retry", tries: tries.length, nextAt: null });
  }
  return out;
}

/** The sentence the email carries about what V19 already did for this job. */
export function recoveryNote(d: RecoveryDecision, canRerun: boolean): string {
  if (d.action === "gave_up") return `V19 re-ran it ${d.tries} times by itself; it still doesn't work.`;
  if (d.action !== "not_safe") return "";
  if (RECOVERY_SAFE.has(d.job.path) && !canRerun) return "V19 couldn't re-run it by itself: this server has no cron secret or https app address set.";
  return "V19 doesn't re-run this job by itself, because a second run could repeat what it does (emails, posts, spending).";
}

/** What the watchdog last did for a job: when, and how the re-run answered. */
export interface RecoveryTry {
  at: Date;
  outcome: string | null;
}

function within(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 60 ? `${m} min` : `${Math.round(m / 60)} h`;
}

function answered(outcome: string | null): string {
  if (outcome === null) return "is still being checked";
  if (outcome === "ok") return "answered OK";
  if (outcome === "timeout") return "ran out of time";
  if (outcome === "unreachable") return "couldn't reach the job";
  if (outcome === "not_started") return "didn't start (it couldn't be recorded)";
  const code = /^http_(\d{3})$/.exec(outcome)?.[1];
  return code ? `got error ${code}` : "failed";
}

/**
 * One plain sentence for the Engine page: what the watchdog is doing about this job by itself, so the
 * founder sees it is already in hand (or that it isn't) without opening logs. Null for healthy jobs.
 */
export function recoveryLine(d: RecoveryDecision | undefined, last: RecoveryTry | null, now: Date, canRerun = true): string | null {
  if (!d) return null;
  if (d.action === "not_safe") {
    return RECOVERY_SAFE.has(d.job.path) && !canRerun
      ? "V19 can't re-run it by itself here: no cron secret or https app address is known."
      : "V19 won't re-run this one by itself: a second run could repeat what it does.";
  }
  const lastText = last ? ` The last try, ${within(now.getTime() - last.at.getTime())} ago, ${answered(last.outcome)}.` : "";
  const times = d.tries === 1 ? "once" : `${d.tries} times`;
  if (d.action === "gave_up") return `V19 re-ran it ${times} by itself and it still doesn't work, so it needs a person.${lastText}`;
  if (d.action === "retry" || d.tries === 0) {
    return d.tries === 0
      ? "V19 will re-run it by itself at the next watchdog check (hourly, at :35)."
      : `V19 re-ran it ${times} by itself.${lastText} It tries again at the next watchdog check.`;
  }
  const next = d.nextAt ? Date.parse(d.nextAt) - now.getTime() : 0;
  return `V19 re-ran it ${times} by itself.${lastText} Next try in about ${within(next)}, at the first watchdog check after that.`;
}
