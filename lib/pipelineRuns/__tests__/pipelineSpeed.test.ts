import { describe, expect, it } from "vitest";
import { approvalWait, measureRun, stat, summarizePipelineSpeed, type SpeedSample } from "../pipelineSpeed";
import { formatGiveBack, formatSpanNote, formatSpeedMinutes } from "../pipelineSpeedWording";

const T0 = Date.parse("2026-12-05T10:00:00Z");
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();

function sample(id: number, o: { created: number; jobs?: Array<[number, number]> | null; status?: string; conclusion?: string; branch?: string; event?: string; sha?: string; path?: string; attempt?: number }): SpeedSample {
  return {
    run: { id, name: "Test", path: o.path ?? ".github/workflows/test.yml", event: o.event ?? "push", head_branch: o.branch ?? "main", head_sha: o.sha ?? `sha${id}`, status: o.status ?? "completed", conclusion: o.conclusion ?? "success", created_at: at(o.created), run_attempt: o.attempt ?? 1, run_number: id, html_url: `https://github.com/o/r/actions/runs/${id}` },
    jobs: o.jobs === null ? null : (o.jobs ?? []).map(([s, e], i) => ({ id: id * 10 + i, name: `job${i}`, status: "completed", conclusion: "success", started_at: at(s), completed_at: at(e), created_at: at(o.created) })),
  };
}

describe("measureRun", () => {
  it("splits push-to-result into waiting and running from job timestamps", () => {
    // created 0; two parallel jobs 10-18 and 12-20 → running = union 10..20 = 10, waiting 10.
    const m = measureRun(sample(1, { created: 0, jobs: [[10, 18], [12, 20]] }))!;
    expect(m.toResult).toBe(20);
    expect(m.running).toBe(10);
    expect(m.waiting).toBe(10);
    expect(m.runnerMinutes).toBe(16);
  });
  it("counts gaps between dependent jobs as waiting", () => {
    const m = measureRun(sample(1, { created: 0, jobs: [[0, 5], [8, 10]] }))!;
    expect(m.running).toBe(7);
    expect(m.waiting).toBe(3);
  });
  it("measures a re-run from its own first job, not from the original push", () => {
    const m = measureRun(sample(1, { created: 0, attempt: 2, jobs: [[300, 305]] }))!;
    expect(m.toResult).toBe(5);
  });
  it("does not measure unfinished runs, runs without jobs, or skipped-only runs", () => {
    expect(measureRun(sample(1, { created: 0, status: "in_progress", jobs: [[1, 2]] }))).toBeNull();
    expect(measureRun(sample(1, { created: 0, jobs: null }))).toBeNull();
    const skipped = sample(1, { created: 0, jobs: [[1, 2]] });
    skipped.jobs![0].conclusion = "skipped";
    expect(measureRun(skipped)).toBeNull();
  });
});

describe("summarizePipelineSpeed", () => {
  it("counts finished runs a newer push replaced before they started", () => {
    const s = summarizePipelineSpeed({ windowDays: 1, defaultBranch: "main", samples: [
      sample(1, { created: 0, jobs: [[0, 10]] }),
      sample(2, { created: 1, jobs: [[10, 20]] }), // waited; run 3 was created at 5, before it started at 10
      sample(3, { created: 5, jobs: [[20, 30]] }),
    ] });
    expect(s.superseded).toEqual({ runs: 1, runnerMinutes: 10 });
    expect(s.recoverableRunnerMinutesPerDay).toBe(10);
    expect(s.runsMeasured).toBe(3);
  });
  it("never treats schedules or manual runs as replaced, and keeps branches apart", () => {
    const s = summarizePipelineSpeed({ windowDays: 1, defaultBranch: "main", samples: [
      sample(1, { created: 0, event: "schedule", jobs: [[10, 20]] }),
      sample(2, { created: 1, event: "schedule", jobs: [[20, 30]] }),
      sample(3, { created: 0, branch: "a", event: "pull_request", jobs: [[10, 20]] }),
      sample(4, { created: 1, branch: "b", event: "pull_request", jobs: [[10, 20]] }),
    ] });
    expect(s.superseded.runs).toBe(0);
  });
  it("counts repeat builds of the same commit by the same workflow", () => {
    const s = summarizePipelineSpeed({ windowDays: 2, defaultBranch: "main", samples: [
      sample(1, { created: 0, branch: "feat", event: "push", sha: "abc", jobs: [[0, 6]] }),
      sample(2, { created: 0, branch: "feat", event: "pull_request", sha: "abc", jobs: [[1, 7]] }),
      sample(3, { created: 0, branch: "feat", event: "pull_request", sha: "abc", path: ".github/workflows/other.yml", jobs: [[1, 3]] }),
    ] });
    expect(s.repeatBuilds).toEqual({ runs: 1, runnerMinutes: 6 });
    // The runs cover 7 minutes of a 2-day window: the total is not spread over 2 days (3 a day would understate).
    expect(s.recoverableRunnerMinutes).toBe(6);
    expect(s.recoverableRunnerMinutesPerDay).toBe(6);
    expect(s.measuredSpanHours).toBe(0.1);
  });
  it("offers to cancel only replaced runs that are still active, never a default-branch run in progress", () => {
    const s = summarizePipelineSpeed({ windowDays: 1, defaultBranch: "main", samples: [
      sample(1, { created: 0, status: "in_progress", jobs: null }), // main, running → keep
      sample(2, { created: 1, status: "queued", jobs: null }), // main, waiting, replaced by 3 → cancel
      sample(3, { created: 2, status: "queued", jobs: null }), // newest → keep
      sample(4, { created: 0, branch: "pr", event: "pull_request", status: "in_progress", jobs: null }), // PR running, replaced → cancel
      sample(5, { created: 1, branch: "pr", event: "pull_request", status: "queued", jobs: null }),
    ] });
    expect(s.cancelCandidates.map((c) => c.runId).sort()).toEqual([2, 4]);
    expect(s.cancelCandidates.find((c) => c.runId === 2)!.replacedByRunId).toBe(3);
  });
  it("reports nothing measured rather than guessing when no jobs were read", () => {
    const s = summarizePipelineSpeed({ windowDays: 7, defaultBranch: "main", samples: [sample(1, { created: 0, jobs: null })] });
    expect(s).toMatchObject({ runsSeen: 1, runsMeasured: 0, toResult: null, waitingToStart: null, running: null, waitingShare: null, recoverableRunnerMinutesPerDay: 0 });
  });
  it("reports the share of run time spent waiting and per-workflow medians", () => {
    const s = summarizePipelineSpeed({ windowDays: 1, defaultBranch: "main", samples: [
      sample(1, { created: 0, sha: "a", jobs: [[30, 40]] }),
      sample(2, { created: 100, sha: "b", jobs: [[100, 110]] }),
    ] });
    expect(s.waitingShare).toBe(0.6);
    expect(s.workflows).toEqual([{ workflowName: "Test", runs: 2, toResultMedian: 25, waitingMedian: 15, runningMedian: 10 }]);
  });
});

describe("stat, approvalWait and formatting", () => {
  it("medians and p90", () => {
    expect(stat([])).toBeNull();
    expect(stat([1, 2, 3, 4])).toEqual({ median: 2.5, p90: 4, count: 4 });
  });
  it("approval wait ignores undecided requests", () => {
    const c = new Date(T0);
    expect(approvalWait([{ createdAt: c, decidedAt: new Date(T0 + 6 * 60_000) }, { createdAt: c, decidedAt: null }])).toEqual({ median: 6, p90: 6, count: 1 });
    expect(approvalWait([])).toBeNull();
  });
  it("formats minutes", () => {
    expect(formatSpeedMinutes(null)).toBe("–");
    expect(formatSpeedMinutes(0.5)).toBe("30s");
    expect(formatSpeedMinutes(4.25)).toBe("4.3 min");
    expect(formatSpeedMinutes(47.8)).toBe("48 min");
    expect(formatSpeedMinutes(102.6)).toBe("1h 43m");
  });
});

describe("formatRunnerMinutes", () => {
  it("adds thousands separators and the unit", async () => {
    const { formatRunnerMinutes } = await import("../pipelineSpeedWording");
    expect(formatRunnerMinutes(1154.2)).toBe("1,154 runner-min");
  });
});

describe("autoCancelTargets", () => {
  const run = (id: number, o: { created: number; status: string; branch?: string; event?: string; path?: string }) =>
    sample(id, { created: o.created, status: o.status, branch: o.branch, event: o.event, path: o.path, jobs: null }).run;
  it("cancels older active runs of the same workflow, branch and event", async () => {
    const { autoCancelTargets } = await import("../pipelineSpeed");
    const trigger = run(10, { created: 10, status: "queued", branch: "feat", event: "pull_request" });
    const targets = autoCancelTargets({ trigger, defaultBranch: "main", activeRuns: [
      trigger,
      run(1, { created: 1, status: "in_progress", branch: "feat", event: "pull_request" }),
      run(2, { created: 2, status: "queued", branch: "feat", event: "pull_request" }),
      run(3, { created: 3, status: "completed", branch: "feat", event: "pull_request" }),
      run(4, { created: 4, status: "queued", branch: "other", event: "pull_request" }),
      run(5, { created: 5, status: "queued", branch: "feat", event: "push" }),
      run(6, { created: 6, status: "queued", branch: "feat", event: "pull_request", path: ".github/workflows/x.yml" }),
      run(11, { created: 11, status: "queued", branch: "feat", event: "pull_request" }),
    ] });
    expect(targets.map((r) => r.id)).toEqual([1, 2]);
  });
  it("leaves a default-branch run in progress and never acts on schedules", async () => {
    const { autoCancelTargets } = await import("../pipelineSpeed");
    const trigger = run(10, { created: 10, status: "queued" });
    expect(autoCancelTargets({ trigger, defaultBranch: "main", activeRuns: [run(1, { created: 1, status: "in_progress" }), run(2, { created: 2, status: "queued" })] }).map((r) => r.id)).toEqual([2]);
    const sched = run(20, { created: 20, status: "queued", event: "schedule" });
    expect(autoCancelTargets({ trigger: sched, defaultBranch: "main", activeRuns: [run(1, { created: 1, status: "queued", event: "schedule" })] })).toEqual([]);
  });
});

describe("measured span", () => {
  it("divides by the days the measured runs cover once they cover more than a day", () => {
    const day = 24 * 60;
    const s = summarizePipelineSpeed({ windowDays: 7, defaultBranch: "main", samples: [
      sample(1, { created: 0, jobs: [[0, 10]] }),
      sample(2, { created: 1, jobs: [[10, 20]] }), // replaced by run 3 before it started: 10 runner-min
      sample(3, { created: 5, jobs: [[20, 30]] }),
      sample(4, { created: 4 * day - 30, jobs: [[4 * day - 30, 4 * day]] }),
    ] });
    expect(s.measuredSpanHours).toBe(96);
    expect(s.recoverableRunnerMinutes).toBe(10);
    expect(s.recoverableRunnerMinutesPerDay).toBe(2.5);
    expect(formatGiveBack(s)).toBe("3 runner-min a day");
    expect(formatSpanNote(s)).toBe("");
  });
  it("words a short span as a total for those hours, never as a day", () => {
    expect(formatGiveBack({ recoverableRunnerMinutes: 120, recoverableRunnerMinutesPerDay: 120, measuredSpanHours: 2.5 })).toBe("120 runner-min in the last 2.5 hours");
    expect(formatGiveBack({ recoverableRunnerMinutes: 4, recoverableRunnerMinutesPerDay: 4, measuredSpanHours: 0.4 })).toBe("4 runner-min in the last 24 min");
    expect(formatSpanNote({ measuredSpanHours: 18 })).toBe(", covering the last 18 hours");
    // Reports from before this field existed keep the old wording.
    expect(formatGiveBack({ recoverableRunnerMinutesPerDay: 9 })).toBe("9 runner-min a day");
  });
});
