import { describe, expect, it } from "vitest";
import { deployHeadline, deployNextAction, deploySummary, failedStepLine, logRefreshMs, orderDeploys, stepProgress, stepTone, type DeployRowInput } from "../deployPresentation";
import { rolloutBatchViews, serverTone } from "../deployPresentation";

const NOW = Date.parse("2026-12-09T12:00:00Z");
const row = (over: Partial<DeployRowInput>): DeployRowInput => ({
  id: "dpl_aaaaaaaaaa", repository: "acme/web", environmentName: "Production", commitSha: "abcdef1234567", status: "succeeded",
  reason: null, failedStep: null, rollbackOf: null, createdAt: "2026-12-09T11:00:00Z", finishedAt: "2026-12-09T11:05:00Z", durationMs: 300_000, steps: [], ...over,
});

describe("orderDeploys", () => {
  it("puts running, then queued, then failures from the last day, then the rest", () => {
    const rows = [
      row({ id: "old-fail", status: "failed", createdAt: "2026-12-07T10:00:00Z", finishedAt: "2026-12-07T10:05:00Z" }),
      row({ id: "ok", status: "succeeded", createdAt: "2026-12-09T11:50:00Z" }),
      row({ id: "fail", status: "failed", createdAt: "2026-12-09T09:00:00Z", finishedAt: "2026-12-09T09:05:00Z" }),
      row({ id: "queued", status: "queued", createdAt: "2026-12-09T11:58:00Z", finishedAt: null }),
      row({ id: "run", status: "running", createdAt: "2026-12-09T11:00:00Z", finishedAt: null }),
      row({ id: "timeout", status: "timed_out", createdAt: "2026-12-09T08:00:00Z", finishedAt: "2026-12-09T08:40:00Z" }),
    ];
    expect(orderDeploys(rows, NOW).map((r) => r.id)).toEqual(["run", "queued", "fail", "timeout", "ok", "old-fail"]);
  });
});

describe("deployHeadline", () => {
  it("names the repository, commit and environment in plain words", () => {
    expect(deployHeadline(row({}))).toBe("acme/web abcdef1 to Production went out.");
    expect(deployHeadline(row({ status: "failed", failedStep: "Migrate" }))).toBe("acme/web abcdef1 to Production failed at “Migrate”. Nothing after it ran.");
    expect(deployHeadline(row({ status: "running", steps: [{ name: "Build", status: "succeeded" }, { name: "Push", status: "running" }] }))).toBe("acme/web abcdef1 to Production is running “Push”.");
    expect(deployHeadline(row({ status: "queued", environmentName: null }))).toBe("acme/web abcdef1 is waiting for the runner to pick it up.");
  });
  it("never calls a timeout a success and says why a deploy was stopped", () => {
    expect(deployHeadline(row({ status: "timed_out" }))).toContain("was not marked as a success");
    expect(deployHeadline(row({ status: "cancelled", reason: "no_runner_available" }))).toBe("acme/web abcdef1 to Production was stopped: no runner picked it up within 30 minutes, nothing ran.");
    expect(deployHeadline(row({ status: "succeeded", rollbackOf: "exec_1" }))).toBe("Rollback of acme/web to Production went out.");
  });
});

describe("deployNextAction", () => {
  it("gives one next action that fits the state", () => {
    expect(deployNextAction(row({ status: "running" })).kind).toBe("watch");
    expect(deployNextAction(row({ status: "failed", failedStep: "Migrate" }))).toEqual({ kind: "why_failed", label: "See why “Migrate” failed" });
    expect(deployNextAction(row({ status: "timed_out" })).kind).toBe("why_failed");
    expect(deployNextAction(row({ status: "cancelled", reason: "no_runner_available" }))).toMatchObject({ kind: "add_runner", href: "/control/runners#servers" });
    expect(deployNextAction(row({ status: "cancelled", reason: "runner_stopped_reporting" })).kind).toBe("why_failed");
    expect(deployNextAction(row({})).kind).toBe("log");
  });
});

describe("steps and summary", () => {
  it("marks each step's tone and counts progress", () => {
    expect(["succeeded", "running", "failed", "timed_out", "skipped", "waiting"].map(stepTone)).toEqual(["done", "now", "failed", "failed", "skipped", "waiting"]);
    expect(stepProgress([{ name: "a", status: "succeeded" }, { name: "b", status: "running" }])).toBe("1 of 2 steps done");
    expect(stepProgress([])).toBeNull();
  });
  it("summarises only what needs a person", () => {
    expect(deploySummary([row({ status: "running" }), row({ status: "failed" })], NOW)).toBe("1 in progress · 1 went wrong in the last day");
    expect(deploySummary([row({})], NOW)).toBe("Nothing needs you");
    expect(deploySummary([], NOW)).toBe("No deploys yet");
  });
  it("refreshes the log only while live and finds the failed step's line", () => {
    expect(logRefreshMs("running")).toBe(3_000);
    expect(logRefreshMs("failed")).toBeNull();
    expect(failedStepLine("== Build\nok\n== Migrate\nboom", "Migrate")).toBe(2);
    expect(failedStepLine("x", null)).toBe(-1);
  });
});

describe("a rollout to several servers", () => {
  const servers = [
    { jobId: "dpl_a", serverId: "s1", serverName: "web-1", batch: 0, status: "succeeded", reason: null, failedStep: null, steps: [] },
    { jobId: "dpl_b", serverId: "s2", serverName: "web-2", batch: 1, status: "failed", reason: null, failedStep: "Migrate", steps: [] },
    { jobId: "dpl_c", serverId: "s3", serverName: "web-3", batch: 2, status: "cancelled", reason: "rollout_stopped", failedStep: null, steps: [] },
  ];
  const row = { id: "dpl_b", repository: "acme/web", environmentName: "Production", commitSha: "abcdef1234", status: "failed", reason: null, failedStep: "Migrate", rollbackOf: null, createdAt: "2026-12-09T12:00:00Z", finishedAt: "2026-12-09T12:05:00Z", durationMs: 1, steps: [], servers };
  it("says where it stopped and what was never touched, and points at that server", () => {
    expect(deployHeadline(row)).toBe("acme/web abcdef1 to Production: stopped after 1 of 3 servers: “Migrate” failed on web-2. Not touched: web-3.");
    expect(deployNextAction(row)).toEqual({ kind: "why_failed", label: "See why “Migrate” failed on web-2" });
  });
  it("groups servers by batch with one word each", () => {
    expect(rolloutBatchViews(servers).map((b) => b.servers.map((s) => `${s.name}: ${s.word}`))).toEqual([["web-1: done"], ["web-2: “Migrate” failed"], ["web-3: not touched"]]);
    expect(serverTone({ status: "held", reason: null })).toBe("waiting");
  });
});
