/**
 * Ops watchdog kernel. Pure; no I/O.
 *
 * The unattended operations (V19 Support's contact-form queue, the hourly status
 * sample and the daily customer notices) run on cron schedules. If a run is missed or
 * a function times out half-way, nobody is watching to notice. This kernel looks at
 * the facts the watchdog gathered and decides what to repair:
 *
 * - support jobs left "running" by a timed-out function go back to the queue (or are
 *   marked failed when they have no attempts left);
 * - contact requests waiting longer than they should are answered now;
 * - contact requests V19 Support gave up on are passed to a person, so no customer is
 *   left without a reply;
 * - a missing status sample is taken now;
 * - missed daily customer notices are sent now (they are de-duplicated by key, so a
 *   catch-up run never sends the same notice twice).
 */

export const OPS_WATCHDOG_LIMITS = {
  /** A support job still "running" after this long was cut off mid-run. */
  stuckRunningMinutes: 15,
  /** The queue runs every 5 minutes; a request due longer than this is overdue. */
  supportBacklogMinutes: 20,
  /** Only escalate failures this recent (older ones predate the watchdog). */
  failedLookbackDays: 7,
  /** The status sample is hourly; two missed samples count as stale. */
  statusSampleStaleMinutes: 130,
  /** The customer notices run daily; this leaves two hours of slack. */
  customerNoticesStaleHours: 26,
  /** At most one alert per check per day. */
  alertCooldownHours: 24,
  /** Same as MAX_ATTEMPTS in lib/supportAgent/jobs.server.ts. */
  supportMaxAttempts: 3,
} as const;

export type OpsCheck = "support_jobs_stuck" | "support_backlog" | "support_jobs_failed" | "status_sampling" | "customer_notices";

export const OPS_CHECK_LABEL: Record<OpsCheck, string> = {
  support_jobs_stuck: "Contact requests stuck mid-answer",
  support_backlog: "Contact requests waiting too long",
  support_jobs_failed: "Contact requests V19 Support could not answer",
  status_sampling: "Hourly status sample missing",
  customer_notices: "Daily customer notices missed",
};

export interface OpsFacts {
  now: Date;
  runningSupportJobs: Array<{ id: string; attempts: number; updatedAt: Date }>;
  /** runAt of the oldest pending contact job that is due, or null. */
  oldestDueSupportJobAt: Date | null;
  failedSupportJobs: Array<{ id: string; leadId: string; updatedAt: Date; escalated: boolean }>;
  lastStatusSampleAt: Date | null;
  lastCustomerNoticesRunAt: Date | null;
  /**
   * Checks whose facts could not be read this run. Their facts are placeholders, so the
   * check is skipped (never treated as "never ran", which would repair what may be fine).
   */
  unread?: ReadonlyArray<OpsCheck>;
}

export type OpsRepair =
  | { check: "support_jobs_stuck"; action: "requeue"; jobIds: string[] }
  | { check: "support_jobs_stuck"; action: "mark_failed"; jobIds: string[] }
  | { check: "support_backlog"; action: "run_support_queue"; waitedMinutes: number }
  | { check: "support_jobs_failed"; action: "escalate"; jobs: Array<{ id: string; leadId: string }> }
  | { check: "status_sampling"; action: "take_status_sample"; lastAt: Date | null }
  | { check: "customer_notices"; action: "run_customer_notices"; lastAt: Date | null };

const MIN = 60_000;

export function planOpsRepairs(f: OpsFacts): OpsRepair[] {
  const L = OPS_WATCHDOG_LIMITS;
  const now = f.now.getTime();
  const repairs: OpsRepair[] = [];
  const known = (c: OpsCheck) => !f.unread?.includes(c);

  const stuck = (known("support_jobs_stuck") ? f.runningSupportJobs : []).filter((j) => now - j.updatedAt.getTime() >= L.stuckRunningMinutes * MIN);
  const requeue = stuck.filter((j) => j.attempts < L.supportMaxAttempts).map((j) => j.id);
  const exhausted = stuck.filter((j) => j.attempts >= L.supportMaxAttempts).map((j) => j.id);
  if (requeue.length) repairs.push({ check: "support_jobs_stuck", action: "requeue", jobIds: requeue });
  if (exhausted.length) repairs.push({ check: "support_jobs_stuck", action: "mark_failed", jobIds: exhausted });

  // Requeued jobs are due now, so they also need the queue to run.
  const waited = known("support_backlog") && f.oldestDueSupportJobAt ? Math.floor((now - f.oldestDueSupportJobAt.getTime()) / MIN) : 0;
  if (requeue.length || waited >= L.supportBacklogMinutes) {
    repairs.push({ check: "support_backlog", action: "run_support_queue", waitedMinutes: Math.max(waited, 0) });
  }

  const toEscalate = (known("support_jobs_failed") ? f.failedSupportJobs : [])
    .filter((j) => !j.escalated && now - j.updatedAt.getTime() <= L.failedLookbackDays * 1440 * MIN)
    .map((j) => ({ id: j.id, leadId: j.leadId }));
  if (toEscalate.length) repairs.push({ check: "support_jobs_failed", action: "escalate", jobs: toEscalate });

  if (known("status_sampling") && (!f.lastStatusSampleAt || now - f.lastStatusSampleAt.getTime() >= L.statusSampleStaleMinutes * MIN)) {
    repairs.push({ check: "status_sampling", action: "take_status_sample", lastAt: f.lastStatusSampleAt });
  }

  if (known("customer_notices") && (!f.lastCustomerNoticesRunAt || now - f.lastCustomerNoticesRunAt.getTime() >= L.customerNoticesStaleHours * 60 * MIN)) {
    repairs.push({ check: "customer_notices", action: "run_customer_notices", lastAt: f.lastCustomerNoticesRunAt });
  }

  return repairs;
}

/** True when a failed repair should email the founder: none sent for this check in the cooldown. */
export function shouldAlert(lastAlertAt: Date | null, now: Date): boolean {
  return !lastAlertAt || now.getTime() - lastAlertAt.getTime() >= OPS_WATCHDOG_LIMITS.alertCooldownHours * 60 * MIN;
}

/** True when a failed job's stored result shows it was already passed to a person. */
export function wasEscalated(result: unknown): boolean {
  return !!result && typeof result === "object" && (result as Record<string, unknown>).escalated === true;
}

export function describeRepair(r: OpsRepair): string {
  switch (r.action) {
    case "requeue": return `Put ${r.jobIds.length} contact request(s) back in the queue after the answering run was cut off.`;
    case "mark_failed": return `Marked ${r.jobIds.length} contact request(s) as failed after their last attempt was cut off.`;
    case "run_support_queue": return r.waitedMinutes > 0 ? `Answered contact requests that had waited ${r.waitedMinutes} minutes.` : "Answered requeued contact requests.";
    case "escalate": return `Passed ${r.jobs.length} contact request(s) V19 Support could not answer to a person, and told each customer.`;
    case "take_status_sample": return r.lastAt ? `Took the missing status sample (last one ${r.lastAt.toISOString()}).` : "Took a status sample (none recorded yet).";
    case "run_customer_notices": return r.lastAt ? `Ran the missed customer notices (last run ${r.lastAt.toISOString()}).` : "Ran the customer notices (no earlier run recorded).";
  }
}
