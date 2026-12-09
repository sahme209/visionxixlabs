import { describe, expect, it } from "vitest";
import { engineAttention, engineJobAnchor, engineJobView, engineVerdict, jobName, sortEngineJobs, type EngineRun } from "../engineStatus";

const now = new Date("2026-12-07T10:07:00Z");
const run = (minAgo: number, outcome: EngineRun["outcome"], note: string | null = null): EngineRun => ({
  startedAt: new Date(now.getTime() - minAgo * 60_000),
  finishedAt: outcome === "running" ? null : new Date(now.getTime() - minAgo * 60_000 + 2_000),
  outcome,
  durationMs: outcome === "running" ? null : 2_000,
  note,
});
const job = { path: "/api/cron/webhook-queue", schedule: "*/5 * * * *" };

describe("engine job status", () => {
  it("names jobs in plain words", () => {
    expect(jobName("/api/cron/webhook-queue")).toBe("Webhook queue");
    expect(jobName("/api/cron/v19-change-tickets")).toBe("V19 change tickets");
    expect(jobName("/api/cron/alert-escalation-tick")).toBe("Alert escalation");
    expect(jobName("/api/notifications/cron-drain-retries")).toBe("Notifications drain retries");
  });

  it("is healthy when the last run finished fine and on time", () => {
    const v = engineJobView(job, [run(2, "ok")], now);
    expect(v.state).toBe("healthy");
    expect(v.headline).toBe("Ran 2 min ago in 2.0 s.");
    expect(v.nextRunAt).toBe("2026-12-07T10:10:00.000Z");
    expect(v.typicalMs).toBe(2_000);
  });

  it("is failing when the last finished run failed, and counts the streak", () => {
    const v = engineJobView(job, [run(2, "failed", "HTTP 500"), run(7, "failed"), run(12, "ok")], now);
    expect(v.state).toBe("failing");
    expect(v.failuresInARow).toBe(2);
    expect(v.headline).toBe("The last 2 runs failed (HTTP 500).");
    expect(v.nextStep).toBeTruthy();
  });

  it("says a run that never finished ran out of time", () => {
    const v = engineJobView(job, [run(9, "running"), run(14, "ok")], now);
    expect(v.state).toBe("timed_out");
    expect(v.recent[0].outcome).toBe("timed_out");
  });

  it("shows a fresh run as running", () => {
    expect(engineJobView(job, [run(1, "running"), run(6, "ok")], now).state).toBe("running");
  });

  it("is late when a scheduled time passed the grace window with no run", () => {
    const v = engineJobView(job, [run(40, "ok")], now);
    expect(v.state).toBe("late");
    expect(v.headline).toMatch(/^Should have run at 09:55 UTC; last ran 40 min ago\.$/);
  });

  it("allows Vercel's start delay before calling a job late", () => {
    expect(engineJobView({ path: "/api/cron/x", schedule: "0 * * * *" }, [run(66, "ok")], now).state).toBe("healthy");
  });

  it("is honest about jobs with no recorded runs and jobs the schedule can't start", () => {
    expect(engineJobView(job, [], now).state).toBe("never_ran");
    expect(engineJobView({ ...job, notWired: "Never runs on schedule." }, [], now)).toMatchObject({ state: "not_wired", headline: "Never runs on schedule." });
  });

  it("puts urgent jobs first and sums them up in one line", () => {
    const views = sortEngineJobs([
      engineJobView({ path: "/api/cron/a", schedule: "*/5 * * * *" }, [run(2, "ok")], now),
      engineJobView({ path: "/api/cron/b", schedule: "*/5 * * * *" }, [run(2, "failed")], now),
      engineJobView({ path: "/api/cron/c", schedule: "*/5 * * * *" }, [run(40, "ok")], now),
    ]);
    expect(views.map((v) => v.state)).toEqual(["failing", "late", "healthy"]);
    expect(engineVerdict(views)).toEqual({ tone: "failure", text: "2 jobs of 3 need you." });
    expect(engineVerdict([views[2]])).toEqual({ tone: "good", text: "The job is running on time." });
  });

  it("says a job that ran but did nothing is idle, not healthy, and keeps it out of Needs attention", () => {
    const idle = engineJobView({ path: "/api/notifications/cron-weekly-digest", schedule: "*/5 * * * *" }, [run(2, "ok", "Idle: No tenants registered for weekly digest. Set AUTONOMY_SCHEDULER_TENANTS.")], now);
    expect(idle.state).toBe("idle");
    expect(idle.headline).toBe("Runs on schedule but did nothing last time: No tenants registered for weekly digest. Set AUTONOMY_SCHEDULER_TENANTS.");
    expect(idle.nextStep).toBeTruthy();
    const terse = engineJobView(job, [run(2, "ok", "Idle: live_truth_off")], now);
    expect(terse.headline).toBe("Runs on schedule but did nothing last time: live_truth_off.");
    // A later run that did work makes it healthy again.
    expect(engineJobView(job, [run(2, "ok", "3 sent"), run(7, "ok", "Idle: switched_off")], now).state).toBe("healthy");
    const healthy = engineJobView({ path: "/api/cron/a", schedule: "*/5 * * * *" }, [run(2, "ok")], now);
    expect(sortEngineJobs([healthy, idle]).map((v) => v.state)).toEqual(["idle", "healthy"]);
    expect(engineVerdict([healthy, idle])).toEqual({ tone: "good", text: "All 2 jobs are running on time. 1 runs but is switched off or not set up." });
    expect(engineAttention({ jobs: [healthy, idle], recorded: true })).toEqual([]);
  });
});

describe("engineAttention", () => {
  const failing = engineJobView({ path: "/api/cron/webhook-queue", schedule: "*/5 * * * *" }, [run(2, "failed", "db_down"), run(7, "failed")], now);
  const late = engineJobView({ path: "/api/cron/expire-approvals", schedule: "0 * * * *" }, [run(180, "ok")], now);
  const healthy = engineJobView({ path: "/api/cron/ops-watchdog", schedule: "*/5 * * * *" }, [run(2, "ok")], now);
  const notWired = engineJobView({ path: "/api/cloud-operator/run-recurring", schedule: "0 * * * *", notWired: "Never runs." }, [], now);

  it("names broken jobs worst first and links each to its row on the Engine page", () => {
    expect(late.state).toBe("late");
    const items = engineAttention({ jobs: [healthy, late, failing, notWired], recorded: true });
    expect(items.map((i) => i.tone)).toEqual(["failure", "attention"]);
    expect(items[0].text).toBe("Webhook queue: The last 2 runs failed (db_down).");
    expect(items[0].href).toBe(`/founder/engine#${engineJobAnchor("/api/cron/webhook-queue")}`);
    expect(engineJobAnchor("/api/cron/webhook-queue")).toBe("job-api-cron-webhook-queue");
    expect(items.every((i) => i.area === "engine")).toBe(true);
  });

  it("leaves standing facts and healthy jobs off, and says nothing when there is no overview", () => {
    expect(engineAttention({ jobs: [healthy, notWired], recorded: true })).toEqual([]);
    expect(engineAttention(null)).toEqual([]);
  });

  it("sums up beyond three named jobs", () => {
    const many = ["a", "b", "c", "d", "e"].map((n) => engineJobView({ path: `/api/cron/${n}`, schedule: "*/5 * * * *" }, [run(2, "failed")], now));
    const items = engineAttention({ jobs: many, recorded: true });
    expect(items).toHaveLength(4);
    expect(items[3]).toEqual({ tone: "failure", area: "engine", text: "2 more scheduled jobs need you.", href: "/founder/engine" });
  });

  it("says plainly when the run records could not be read", () => {
    const items = engineAttention({ jobs: [], recorded: false });
    expect(items).toHaveLength(1);
    expect(items[0].text).toMatch(/could not be read/);
  });
});

describe("slowing jobs", () => {
  const timed = (minAgo: number, ms: number): EngineRun => ({ startedAt: new Date(now.getTime() - minAgo * 60_000), finishedAt: new Date(now.getTime() - minAgo * 60_000 + ms), outcome: "ok", durationMs: ms, note: null });

  it("flags a run that took several times its usual time, with plain numbers", () => {
    const v = engineJobView(job, [timed(2, 48_000), timed(7, 12_000), timed(12, 11_000), timed(17, 13_000)], now);
    expect(v.state).toBe("slowing");
    expect(v.headline).toBe("The last run worked but took 48 s, about 4 times its usual 12 s.");
    expect(v.nextStep).toMatch(/time budget/);
    expect(engineAttention({ jobs: [v], recorded: true })).toEqual([
      { tone: "attention", area: "engine", text: `Webhook queue: ${v.headline}`, href: `/founder/engine#${engineJobAnchor(job.path)}` },
    ]);
  });

  it("leaves short jobs, thin history and steady jobs alone", () => {
    expect(engineJobView(job, [timed(2, 9_000), timed(7, 1_000), timed(12, 1_000), timed(17, 1_000)], now).state).toBe("healthy");
    expect(engineJobView(job, [timed(2, 48_000), timed(7, 12_000), timed(12, 12_000)], now).state).toBe("healthy");
    expect(engineJobView(job, [timed(2, 30_000), timed(7, 12_000), timed(12, 12_000), timed(17, 12_000)], now).state).toBe("healthy");
  });

  it("ranks slowing after late and before not wired", () => {
    const slow = engineJobView(job, [timed(2, 48_000), timed(7, 12_000), timed(12, 11_000), timed(17, 13_000)], now);
    const late = engineJobView({ path: "/api/cron/b", schedule: "0 * * * *" }, [run(180, "ok")], now);
    const nw = engineJobView({ path: "/api/x", schedule: "0 * * * *", notWired: "No." }, [], now);
    expect(sortEngineJobs([nw, slow, late]).map((j) => j.state)).toEqual(["late", "slowing", "not_wired"]);
    expect(engineVerdict([slow])).toEqual({ tone: "attention", text: "1 job of 1 needs you." });
  });
});
