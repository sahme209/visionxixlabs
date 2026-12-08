import { describe, expect, it } from "vitest";
import { attemptLogTail, attemptRecord, CI_ATTEMPT_LOG_BYTES, failedStepName, flakyVerdict, parseAttempts, ciScopeOf, runnerTakes, someRunnerTakes, supersededMainJobs, appendTail, CI_SUPERSEDED_REASON, ciRerunRefusal, ciReasonLabel, ciStatusFor, summarizeRunnerSpeed, supersededJobs, waitAndRun, waitAndRunLabel, ciTarget, cleanStepReports, formatDuration, parsePipeline, speedComparison, githubYardstick, validRunnerLimits } from "../ciKernel";

const repo = { full_name: "acme/web", name: "web", owner: { login: "acme" }, default_branch: "main" };
const sha = "a".repeat(40);

describe("parsePipeline", () => {
  it("accepts Debian package names to install before the steps, and nothing that could reach the shell", () => {
    const r = parsePipeline(JSON.stringify({ packages: ["jq", "libssl-dev", "g++", "jq"], steps: [{ name: "a", run: "b" }] }));
    expect(r.ok && r.pipeline.packages).toEqual(["jq", "libssl-dev", "g++"]);
    for (const packages of [["jq; rm -rf /"], ["$(id)"], ["-y"], ["JQ"], "jq", Array.from({ length: 21 }, (_, i) => `p${i}x`)]) {
      expect(parsePipeline(JSON.stringify({ packages, steps: [{ name: "a", run: "b" }] }))).toEqual({ ok: false, error: "pipeline_invalid_packages" });
    }
  });
  it("accepts the documented shape with defaults", () => {
    const r = parsePipeline(JSON.stringify({ steps: [{ name: "Install", run: "npm ci" }, { name: "Test", run: "npm test", timeoutMinutes: 10 }] }));
    expect(r).toEqual({ ok: true, pipeline: { image: "node:24-bookworm", timeoutMinutes: 40, env: {}, packages: [], steps: [{ name: "Install", run: "npm ci", timeoutMinutes: 40 }, { name: "Test", run: "npm test", timeoutMinutes: 10 }] } });
  });
  it("refuses images that can't drop root safely or aren't official Node.js images", () => {
    for (const image of ["node:24-alpine", "ubuntu:24.04", "evil/node:24", "node:24;rm", "node"]) {
      expect(parsePipeline(JSON.stringify({ image, steps: [{ name: "a", run: "b" }] }))).toEqual({ ok: false, error: "pipeline_invalid_image" });
    }
    expect(parsePipeline(JSON.stringify({ image: `node:24-bookworm-slim@sha256:${"b".repeat(64)}`, steps: [{ name: "a", run: "b" }] })).ok).toBe(true);
  });
  it("caps steps, timeouts and env", () => {
    expect(parsePipeline("nope")).toEqual({ ok: false, error: "pipeline_not_json" });
    expect(parsePipeline(JSON.stringify({ steps: [] }))).toEqual({ ok: false, error: "pipeline_no_steps" });
    expect(parsePipeline(JSON.stringify({ steps: Array.from({ length: 21 }, () => ({ name: "a", run: "b" })) }))).toEqual({ ok: false, error: "pipeline_too_many_steps" });
    expect(parsePipeline(JSON.stringify({ timeoutMinutes: 61, steps: [{ name: "a", run: "b" }] }))).toEqual({ ok: false, error: "pipeline_invalid_timeout" });
    expect(parsePipeline(JSON.stringify({ env: { PATH: "/x" }, steps: [{ name: "a", run: "b" }] }))).toEqual({ ok: false, error: "pipeline_invalid_env" });
    expect(parsePipeline(JSON.stringify({ env: { NODE_OPTIONS: "a\nb" }, steps: [{ name: "a", run: "b" }] }))).toEqual({ ok: false, error: "pipeline_invalid_env" });
    for (const key of ["STEP_0", "SHLVL", "PACKAGES", "STEP_COUNT"]) expect(parsePipeline(JSON.stringify({ env: { [key]: "x" }, steps: [{ name: "a", run: "b" }] }))).toEqual({ ok: false, error: "pipeline_invalid_env" });
    const r = parsePipeline(JSON.stringify({ timeoutMinutes: 10, steps: [{ name: "a", run: "b", timeoutMinutes: 30 }] }));
    expect(r.ok && r.pipeline.steps[0]!.timeoutMinutes).toBe(10);
  });
});

describe("ciTarget", () => {
  const pr = (overrides: Record<string, unknown> = {}) => ({ action: "synchronize", repository: repo, pull_request: { number: 7, state: "open", head: { sha, ref: "feature", repo: { full_name: "acme/web" } }, base: { repo: { full_name: "acme/web" } }, ...overrides } });
  it("tests same-repository pull request heads", () => {
    expect(ciTarget("pull_request", pr())).toEqual({ owner: "acme", name: "web", commitSha: sha, ref: "feature", prNumber: 7, event: "pull_request" });
  });
  it("never runs a fork's code", () => {
    expect(ciTarget("pull_request", pr({ head: { sha, ref: "x", repo: { full_name: "stranger/web" } } }))).toBeNull();
  });
  it("ignores closed pull requests and other actions", () => {
    expect(ciTarget("pull_request", pr({ state: "closed" }))).toBeNull();
    expect(ciTarget("pull_request", { ...pr(), action: "labeled" })).toBeNull();
  });
  it("tests pushes to the default branch only", () => {
    expect(ciTarget("push", { ref: "refs/heads/main", after: sha, repository: repo })).toEqual({ owner: "acme", name: "web", commitSha: sha, ref: "main", prNumber: null, event: "push" });
    expect(ciTarget("push", { ref: "refs/heads/feature", after: sha, repository: repo })).toBeNull();
    expect(ciTarget("push", { ref: "refs/heads/main", after: "0".repeat(40), deleted: true, repository: repo })).toBeNull();
  });
});

describe("status, speed and logs", () => {
  it("writes GitHub states", () => {
    expect(ciStatusFor("queued", null).state).toBe("pending");
    expect(ciStatusFor("succeeded", 95_000)).toEqual({ state: "success", description: "Passed on a V19 runner in 1m 35s" });
    expect(ciStatusFor("failed", 5000, "exit 3").state).toBe("failure");
    expect(ciStatusFor("cancelled", null).state).toBe("error");
    expect(ciStatusFor("failed", null, "x".repeat(300)).description.length).toBeLessThanOrEqual(140);
  });
  it("compares with GitHub honestly in both directions", () => {
    expect(speedComparison(8 * 60_000, 57 * 60_000)).toEqual({ faster: true, label: "7.1× faster than GitHub (57m)" });
    expect(speedComparison(10 * 60_000, 5 * 60_000)).toEqual({ faster: false, label: "2.0× slower than GitHub (5m)" });
    expect(speedComparison(100_000, 105_000)?.label).toMatch(/About as fast/);
    expect(speedComparison(null, 1)).toBeNull();
  });
  it("formats durations and keeps the end of a log", () => {
    expect(formatDuration(3_725_000)).toBe("1h 2m");
    expect(appendTail("abc", "def", 4)).toBe("cdef");
  });
  it("keeps step reports to the pipeline's own names", () => {
    const parsed = parsePipeline(JSON.stringify({ steps: [{ name: "Install", run: "npm ci" }] }));
    if (!parsed.ok) throw new Error("parse");
    expect(cleanStepReports([{ name: "renamed", status: "succeeded", durationMs: 12.4 }], parsed.pipeline)).toEqual([{ name: "Install", status: "succeeded", durationMs: 12 }]);
    expect(cleanStepReports([{ status: "succeeded" }, { status: "succeeded" }], parsed.pipeline)).toBeNull();
    expect(cleanStepReports([{ status: "hacked" }], parsed.pipeline)).toBeNull();
  });
  it("bounds runner limits", () => {
    expect(validRunnerLimits(3, 14_336)).toEqual({ cpus: 3, memoryMb: 14_336 });
    expect(validRunnerLimits(0, 4096)).toBeNull();
    expect(validRunnerLimits(2, 1024)).toBeNull();
  });
});

describe("supersededJobs", () => {
  const old = "b".repeat(40);
  const open = [
    { id: "q", prNumber: 7, event: "pull_request", commitSha: old, status: "queued" },
    { id: "r", prNumber: 7, event: "pull_request", commitSha: "d".repeat(40), status: "running" },
    { id: "same", prNumber: 7, event: "pull_request", commitSha: sha, status: "queued" },
    { id: "other", prNumber: 8, event: "pull_request", commitSha: old, status: "queued" },
    { id: "done", prNumber: 7, event: "pull_request", commitSha: old, status: "succeeded" },
    { id: "main", prNumber: null, event: "push", commitSha: old, status: "queued" },
  ];
  it("picks only unfinished jobs of the same pull request on an older commit", () => {
    expect(supersededJobs({ event: "pull_request", prNumber: 7, commitSha: sha }, open).map((j) => j.id)).toEqual(["q", "r"]);
  });
  it("never supersedes anything for a push to the default branch", () => {
    expect(supersededJobs({ event: "push", prNumber: null, commitSha: sha }, open)).toEqual([]);
  });
});

describe("waitAndRun", () => {
  const t = (m: number) => new Date(Date.UTC(2026, 11, 6, 10, m));
  it("splits a finished job into runner wait and run time", () => {
    const split = waitAndRun(t(0), t(4), t(15));
    expect(split).toEqual({ waitMs: 240_000, runMs: 660_000 });
    expect(waitAndRunLabel(split, "succeeded")).toBe("Waited 4m for a runner · ran 11m");
  });
  it("counts a queued job's wait up to now, and a job cancelled in the queue has no run", () => {
    expect(waitAndRunLabel(waitAndRun(t(0).toISOString(), null, null, t(3)), "queued")).toBe("Waiting 3m for a runner");
    expect(waitAndRunLabel(waitAndRun(t(0), null, t(2)), "cancelled")).toBe("Waited 2m for a runner");
    expect(waitAndRunLabel(waitAndRun(t(0), t(1), null, t(6)), "running")).toBe("Waited 1m for a runner · running 5m");
  });
  it("says nothing for a date it can't read", () => {
    expect(waitAndRunLabel(waitAndRun("nonsense", null, null), "queued")).toBeNull();
  });
});

describe("ciReasonLabel", () => {
  it("puts stored reasons in plain words", () => {
    expect(ciReasonLabel(CI_SUPERSEDED_REASON)).toBe("stopped because a newer commit was pushed");
    expect(ciReasonLabel("pipeline_no_steps")).toBe("pipeline no steps");
    expect(ciReasonLabel(null)).toBeNull();
  });
});

describe("summarizeRunnerSpeed", () => {
  const t = (m: number) => new Date(Date.UTC(2026, 11, 6, 10, m));
  const job = (wait: number, run: number, github: number | null, status = "succeeded") => ({ status, createdAt: t(0), claimedAt: t(wait), finishedAt: t(wait + run), durationMs: (wait + run) * 60_000, githubDurationMs: github === null ? null : github * 60_000 });
  it("is null until a job has passed", () => {
    expect(summarizeRunnerSpeed([])).toBeNull();
    expect(summarizeRunnerSpeed([job(1, 10, 30, "failed"), { ...job(1, 10, 30), claimedAt: null }])).toBeNull();
  });
  it("gives medians of passing jobs and compares only commits GitHub also timed", () => {
    const s = summarizeRunnerSpeed([job(1, 11, 57), job(2, 12, null), job(5, 13, 20), job(0, 9, 30, "cancelled")])!;
    expect(s).toMatchObject({ jobs: 3, toResultMs: 14 * 60_000, waitMs: 2 * 60_000, runMs: 12 * 60_000 });
    expect(s.paired).toMatchObject({ jobs: 2, v19Ms: 18 * 60_000, githubMs: 57 * 60_000, faster: true });
    expect(s.paired!.label).toBe("3.2× faster than GitHub (57m)");
  });
  it("leaves the comparison out when GitHub's time isn't in, and says slower when it is slower", () => {
    expect(summarizeRunnerSpeed([job(1, 11, null)])!.paired).toBeNull();
    expect(summarizeRunnerSpeed([job(10, 20, 10)])!.paired).toMatchObject({ faster: false, label: "3.0× slower than GitHub (10m)" });
  });
});

describe("ciRerunRefusal", () => {
  const pipeline = { steps: [{ name: "Test", run: "npm test" }] };
  it("lets a failed, timed-out or person-cancelled job run again", () => {
    for (const status of ["failed", "timed_out"]) expect(ciRerunRefusal({ status, reason: null, pipeline })).toBeNull();
    expect(ciRerunRefusal({ status: "cancelled", reason: "cancelled_by_person", pipeline })).toBeNull();
  });
  it("refuses unfinished, passed, superseded and invalid-pipeline jobs", () => {
    expect(ciRerunRefusal({ status: "running", reason: null, pipeline })).toBe("job_not_finished");
    expect(ciRerunRefusal({ status: "queued", reason: null, pipeline })).toBe("job_not_finished");
    expect(ciRerunRefusal({ status: "succeeded", reason: null, pipeline })).toBe("job_passed");
    expect(ciRerunRefusal({ status: "cancelled", reason: CI_SUPERSEDED_REASON, pipeline })).toBe("job_superseded");
    expect(ciRerunRefusal({ status: "failed", reason: "pipeline_no_steps", pipeline: {} })).toBe("pipeline_invalid");
  });
});

describe("runner scope", () => {
  it("reads unknown values as the default", () => {
    expect(ciScopeOf("newest_main")).toBe("newest_main");
    for (const v of [undefined, null, "", "push", 1]) expect(ciScopeOf(v)).toBe("all");
  });
  it("a main-only runner takes pushes and leaves pull requests", () => {
    expect(runnerTakes("newest_main", "push")).toBe(true);
    expect(runnerTakes("newest_main", "pull_request")).toBe(false);
    expect(runnerTakes("all", "pull_request")).toBe(true);
    expect(someRunnerTakes([], "push")).toBe(false);
    expect(someRunnerTakes(["newest_main"], "pull_request")).toBe(false);
    expect(someRunnerTakes(["newest_main", "all"], "pull_request")).toBe(true);
  });
  it("replaces only waiting older pushes to the same branch, and only when every runner is main-only", () => {
    const target = { event: "push" as const, ref: "main", commitSha: "b".repeat(40) };
    const open = [
      { id: "old", event: "push", ref: "main", commitSha: "a".repeat(40), status: "queued" },
      { id: "running", event: "push", ref: "main", commitSha: "c".repeat(40), status: "running" },
      { id: "same", event: "push", ref: "main", commitSha: "b".repeat(40), status: "queued" },
      { id: "other", event: "push", ref: "release", commitSha: "d".repeat(40), status: "queued" },
      { id: "pr", event: "pull_request", ref: "main", commitSha: "e".repeat(40), status: "queued" },
    ];
    expect(supersededMainJobs(target, ["newest_main"], open).map((j) => j.id)).toEqual(["old"]);
    expect(supersededMainJobs(target, ["newest_main", "all"], open)).toEqual([]);
    expect(supersededMainJobs(target, [], open)).toEqual([]);
    expect(supersededMainJobs({ ...target, event: "pull_request" }, ["newest_main"], open)).toEqual([]);
  });
});

describe("V19 Secrets names in pipelines", () => {
  it("keeps valid unique names", () => {
    const r = parsePipeline(JSON.stringify({ secrets: ["npm_token", "npm_token"], steps: [{ name: "a", run: "b" }] }));
    expect(r.ok && r.pipeline.secrets).toEqual(["npm_token"]);
  });
  it("refuses invalid names", () => {
    expect(parsePipeline(JSON.stringify({ secrets: ["NPM TOKEN"], steps: [{ name: "a", run: "b" }] }))).toEqual({ ok: false, error: "pipeline_invalid_secrets" });
  });
});

describe("githubYardstick", () => {
  const run = (name: string, conclusion: string | null, minutes: number, status = "completed") => ({ name, status, conclusion, created_at: "2026-12-07T10:00:00Z", updated_at: new Date(Date.parse("2026-12-07T10:00:00Z") + minutes * 60_000).toISOString() });
  it("measures against the slowest passing run, and only when GitHub finished its own work on the commit", () => {
    expect(githubYardstick([run("Test", "success", 11), run("Lint", "success", 2), run("Docs", "skipped", 30)])).toEqual({ name: "Test", ms: 660_000 });
    // A busy default branch: the Test run was replaced after 81 seconds while a small workflow passed in 2 minutes.
    expect(githubYardstick([run("Test", "cancelled", 1.35), run("Lint", "success", 2)])).toBeNull();
    expect(githubYardstick([run("Lint", "success", 2), run("Desktop", "failure", 40)])).toBeNull();
  });
  it("gives no comparison when nothing passed on GitHub", () => {
    expect(githubYardstick([run("Test", "cancelled", 1.35), run("Desktop", "failure", 40)])).toBeNull();
    expect(githubYardstick([run("Test", "success", 5, "in_progress")])).toBeNull();
    expect(githubYardstick([])).toBeNull();
  });
});

describe("attempts on one commit", () => {
  const failed = { attempt: 1, status: "failed", reason: null, exitCode: 1, durationMs: 10, finishedAt: null, failedStep: "Test", logTail: null, rerunBy: "u1" };
  it("refuses a rerun once a commit has been tested five times", () => {
    const pipeline = { steps: [{ name: "Test", run: "npm test" }] };
    expect(ciRerunRefusal({ status: "failed", reason: null, pipeline, attempt: 4 })).toBeNull();
    expect(ciRerunRefusal({ status: "failed", reason: null, pipeline, attempt: 5 })).toBe("attempt_limit");
  });
  it("names the first step that failed or timed out", () => {
    expect(failedStepName([{ name: "Install", status: "succeeded" }, { name: "Test", status: "timed_out" }, { name: "Lint", status: "failed" }])).toBe("Test");
    expect(failedStepName([{ name: "Install", status: "succeeded" }])).toBeNull();
    expect(failedStepName(null)).toBeNull();
  });
  it("keeps only the end of a long log, from a line start", () => {
    expect(attemptLogTail("short")).toBe("short");
    expect(attemptLogTail(null)).toBeNull();
    const long = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join("\n");
    const tail = attemptLogTail(long)!;
    expect(new TextEncoder().encode(tail).length).toBeLessThanOrEqual(CI_ATTEMPT_LOG_BYTES);
    expect(tail.endsWith("line 2999")).toBe(true);
    expect(tail.startsWith("line ")).toBe(true);
  });
  it("records the attempt being replaced and reads stored attempts back safely", () => {
    const record = attemptRecord({ attempt: 2, status: "timed_out", reason: "runner_stopped_reporting", exitCode: null, durationMs: 9, finishedAt: new Date("2026-12-08T10:00:00Z"), steps: [{ name: "Build", status: "timed_out" }], logTail: "..." }, "u2");
    expect(record).toEqual({ attempt: 2, status: "timed_out", reason: "runner_stopped_reporting", exitCode: null, durationMs: 9, finishedAt: "2026-12-08T10:00:00.000Z", failedStep: "Build", logTail: "...", rerunBy: "u2" });
    expect(parseAttempts([record, { attempt: "x" }, null, { attempt: 3, status: "running" }])).toEqual([record]);
    expect(parseAttempts("nope")).toEqual([]);
  });
  it("calls a pass after a failure on the same commit flaky, and nothing else", () => {
    expect(flakyVerdict({ status: "succeeded", attempt: 2, attempts: [failed] })).toEqual({ label: "Flaky: passed on attempt 2 after attempt 1 failed on the same commit", failedStep: "Test" });
    expect(flakyVerdict({ status: "succeeded", attempt: 3, attempts: [failed, { ...failed, attempt: 2, failedStep: null }] })?.label).toBe("Flaky: passed on attempt 3 after 2 attempts failed on the same commit");
    expect(flakyVerdict({ status: "succeeded", attempt: 2, attempts: [{ ...failed, status: "cancelled" }] })).toBeNull();
    expect(flakyVerdict({ status: "failed", attempt: 2, attempts: [failed] })).toBeNull();
    expect(flakyVerdict({ status: "succeeded", attempt: 1, attempts: null })).toBeNull();
  });
});
