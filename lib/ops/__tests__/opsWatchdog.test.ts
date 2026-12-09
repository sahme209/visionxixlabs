import { describe, expect, it } from "vitest";
import { OPS_CHECK_LABEL, describeRepair, planOpsRepairs, shouldAlert, wasEscalated, type OpsFacts } from "../opsWatchdog";

const NOW = new Date("2026-12-03T12:00:00Z");
const minsAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const healthy = (over: Partial<OpsFacts> = {}): OpsFacts => ({
  now: NOW,
  runningSupportJobs: [],
  oldestDueSupportJobAt: null,
  failedSupportJobs: [],
  lastStatusSampleAt: minsAgo(30),
  lastCustomerNoticesRunAt: minsAgo(60 * 20),
  ...over,
});

describe("ops watchdog kernel", () => {
  it("does nothing when everything ran on time", () => {
    expect(planOpsRepairs(healthy())).toEqual([]);
  });

  it("leaves a job alone while it is still plausibly running", () => {
    expect(planOpsRepairs(healthy({ runningSupportJobs: [{ id: "j", attempts: 1, updatedAt: minsAgo(5) }] }))).toEqual([]);
  });

  it("requeues a job cut off mid-run and runs the queue for it", () => {
    const plan = planOpsRepairs(healthy({ runningSupportJobs: [{ id: "j", attempts: 1, updatedAt: minsAgo(15) }] }));
    expect(plan).toEqual([
      { check: "support_jobs_stuck", action: "requeue", jobIds: ["j"] },
      { check: "support_backlog", action: "run_support_queue", waitedMinutes: 0 },
    ]);
  });

  it("marks a cut-off job with no attempts left as failed instead of requeuing it", () => {
    const plan = planOpsRepairs(healthy({ runningSupportJobs: [{ id: "j", attempts: 3, updatedAt: minsAgo(60) }] }));
    expect(plan).toEqual([{ check: "support_jobs_stuck", action: "mark_failed", jobIds: ["j"] }]);
  });

  it("answers requests that waited too long, but not ones just due", () => {
    expect(planOpsRepairs(healthy({ oldestDueSupportJobAt: minsAgo(19) }))).toEqual([]);
    expect(planOpsRepairs(healthy({ oldestDueSupportJobAt: minsAgo(45) }))).toEqual([{ check: "support_backlog", action: "run_support_queue", waitedMinutes: 45 }]);
  });

  it("passes recent unescalated failures to a person, once", () => {
    const plan = planOpsRepairs(healthy({
      failedSupportJobs: [
        { id: "a", leadId: "la", updatedAt: minsAgo(30), escalated: false },
        { id: "b", leadId: "lb", updatedAt: minsAgo(30), escalated: true },
        { id: "c", leadId: "lc", updatedAt: minsAgo(60 * 24 * 8), escalated: false },
      ],
    }));
    expect(plan).toEqual([{ check: "support_jobs_failed", action: "escalate", jobs: [{ id: "a", leadId: "la" }] }]);
  });

  it("takes a status sample when two hourly samples were missed or none exists", () => {
    expect(planOpsRepairs(healthy({ lastStatusSampleAt: minsAgo(129) }))).toEqual([]);
    expect(planOpsRepairs(healthy({ lastStatusSampleAt: minsAgo(130) }))).toEqual([{ check: "status_sampling", action: "take_status_sample", lastAt: minsAgo(130) }]);
    expect(planOpsRepairs(healthy({ lastStatusSampleAt: null }))).toEqual([{ check: "status_sampling", action: "take_status_sample", lastAt: null }]);
  });

  it("runs missed customer notices after 26 hours", () => {
    expect(planOpsRepairs(healthy({ lastCustomerNoticesRunAt: minsAgo(60 * 25) }))).toEqual([]);
    expect(planOpsRepairs(healthy({ lastCustomerNoticesRunAt: minsAgo(60 * 27) }))).toEqual([{ check: "customer_notices", action: "run_customer_notices", lastAt: minsAgo(60 * 27) }]);
  });

  it("alerts at most once per day per check", () => {
    expect(shouldAlert(null, NOW)).toBe(true);
    expect(shouldAlert(minsAgo(60 * 23), NOW)).toBe(false);
    expect(shouldAlert(minsAgo(60 * 24), NOW)).toBe(true);
  });

  it("reads the escalated marker only when it is exactly true", () => {
    expect(wasEscalated({ escalated: true })).toBe(true);
    expect(wasEscalated({ escalated: "true" })).toBe(false);
    expect(wasEscalated(null)).toBe(false);
    expect(wasEscalated("escalated")).toBe(false);
  });

  it("describes every repair in plain words and labels every check", () => {
    const all = planOpsRepairs({
      now: NOW,
      runningSupportJobs: [{ id: "a", attempts: 1, updatedAt: minsAgo(20) }, { id: "b", attempts: 3, updatedAt: minsAgo(20) }],
      oldestDueSupportJobAt: minsAgo(30),
      failedSupportJobs: [{ id: "c", leadId: "l", updatedAt: minsAgo(10), escalated: false }],
      lastStatusSampleAt: null,
      lastCustomerNoticesRunAt: null,
    });
    expect(all.map((r) => r.action)).toEqual(["requeue", "mark_failed", "run_support_queue", "escalate", "take_status_sample", "run_customer_notices"]);
    for (const r of all) {
      expect(describeRepair(r).length).toBeGreaterThan(10);
      expect(OPS_CHECK_LABEL[r.check]).toBeTruthy();
    }
  });
});

describe("ops watchdog kernel: facts it could not read", () => {
  it("skips a check whose facts were not read instead of repairing it as if it never ran", () => {
    // Placeholders for unread facts look like "never ran"; without the unread list this
    // would take a status sample and re-send customer notices on every read failure.
    const plan = planOpsRepairs(healthy({ lastStatusSampleAt: null, lastCustomerNoticesRunAt: null, unread: ["status_sampling", "customer_notices"] }));
    expect(plan).toEqual([]);
  });

  it("still repairs the checks it could read", () => {
    const plan = planOpsRepairs(healthy({
      lastStatusSampleAt: null,
      oldestDueSupportJobAt: minsAgo(45),
      runningSupportJobs: [{ id: "j", attempts: 1, updatedAt: minsAgo(30) }],
      unread: ["status_sampling", "support_jobs_failed"],
      failedSupportJobs: [{ id: "f", leadId: "l", updatedAt: minsAgo(10), escalated: false }],
    }));
    expect(plan).toEqual([
      { check: "support_jobs_stuck", action: "requeue", jobIds: ["j"] },
      { check: "support_backlog", action: "run_support_queue", waitedMinutes: 45 },
    ]);
  });

  it("does not requeue stuck jobs or run the queue for them when those reads failed", () => {
    const plan = planOpsRepairs(healthy({ unread: ["support_jobs_stuck", "support_backlog"], runningSupportJobs: [{ id: "j", attempts: 1, updatedAt: minsAgo(30) }], oldestDueSupportJobAt: minsAgo(45) }));
    expect(plan).toEqual([]);
  });
});
