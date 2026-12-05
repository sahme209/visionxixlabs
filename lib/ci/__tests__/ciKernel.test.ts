import { describe, expect, it } from "vitest";
import { appendTail, ciStatusFor, ciTarget, cleanStepReports, formatDuration, parsePipeline, speedComparison, validRunnerLimits } from "../ciKernel";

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
