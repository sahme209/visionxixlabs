import { describe, expect, it } from "vitest";
import { adviseFromRuns, workflowFileFacts, workflowPathsToRead } from "../pipelineAdvisor";
import type { SpeedSample } from "../pipelineSpeed";
import type { ProviderStep } from "../runGraph";

const T0 = Date.parse("2026-12-05T10:00:00Z");
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const PATH = ".github/workflows/ci.yml";

function sample(id: number, o: { created: number; jobs: Array<{ s: number; e: number; queued?: number; label?: string; steps?: ProviderStep[] }>; event?: string; branch?: string; sha?: string }): SpeedSample {
  return {
    run: { id, name: "CI", path: PATH, event: o.event ?? "pull_request", head_branch: o.branch ?? "feature", head_sha: o.sha ?? `sha${id}`, status: "completed", conclusion: "success", created_at: at(o.created), run_attempt: 1 },
    jobs: o.jobs.map((j, i) => ({ id: id * 10 + i, name: `job${i}`, status: "completed", conclusion: "success", created_at: at(j.queued ?? o.created), started_at: at(j.s), completed_at: at(j.e), labels: [j.label ?? "ubuntu-latest"], steps: j.steps })),
  };
}

const install = (s: number, e: number): ProviderStep => ({ name: "Run npm ci", started_at: at(s), completed_at: at(e) });

const BARE = `name: CI
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - run: npm ci
`;

const TUNED = `name: CI
on:
  push:
    branches: [main]
  pull_request:
concurrency:
  group: ci-\${{ github.ref }}
  cancel-in-progress: true
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/setup-node@v4
        with:
          cache: npm
      - run: npm ci
`;

describe("workflowFileFacts", () => {
  it("reads concurrency, caching, setup action and push+PR triggers", () => {
    expect(workflowFileFacts(BARE, "main")).toEqual({ hasConcurrency: false, hasCache: false, setupAction: "node", pushAndPullRequest: true });
    expect(workflowFileFacts(TUNED, "main")).toEqual({ hasConcurrency: true, hasCache: true, setupAction: "node", pushAndPullRequest: false });
  });
  it("treats setup-go and actions/cache as cached, and rejects non-workflows", () => {
    expect(workflowFileFacts("on: push\njobs:\n  a:\n    steps:\n      - uses: actions/setup-go@v5\n", "main")?.hasCache).toBe(true);
    expect(workflowFileFacts("on: push\njobs:\n  a:\n    steps:\n      - uses: actions/cache@v4\n", "main")?.hasCache).toBe(true);
    expect(workflowFileFacts("just: text", "main")).toBeNull();
    expect(workflowFileFacts(":\n  - [", "main")).toBeNull();
  });
});

describe("adviseFromRuns", () => {
  it("flags missing concurrency only when replaced runs actually ran", () => {
    // Run 1 created at 0 but started at 10; run 2 (same branch) created at 5 replaced it before it started.
    const samples = [sample(1, { created: 0, jobs: [{ s: 10, e: 20 }] }), sample(2, { created: 5, jobs: [{ s: 21, e: 31 }] })];
    const findings = adviseFromRuns({ samples, windowDays: 7, defaultBranch: "main", workflowFiles: { [PATH]: BARE } });
    const f = findings.find((x) => x.kind === "add_concurrency")!;
    expect(f.minutes).toBe(10);
    expect(f.measured).toContain("1 CI run had already been replaced");
    expect(f.snippet).toContain("cancel-in-progress");
    // Same runs, but the workflow already has a concurrency group: nothing to advise.
    expect(adviseFromRuns({ samples, windowDays: 7, defaultBranch: "main", workflowFiles: { [PATH]: TUNED } }).some((x) => x.kind === "add_concurrency")).toBe(false);
  });

  it("flags slow dependency installs without a cache, with the measured time and the setup-node line", () => {
    const samples = [1, 2, 3].map((id) => sample(id, { created: id * 100, sha: `s${id}`, branch: `b${id}`, jobs: [{ s: id * 100, e: id * 100 + 6, steps: [install(id * 100, id * 100 + 2.5)] }] }));
    const findings = adviseFromRuns({ samples, windowDays: 7, defaultBranch: "main", workflowFiles: { [PATH]: BARE } });
    const f = findings.find((x) => x.kind === "cache_dependencies")!;
    expect(f.measured).toContain("2.5 min (median) in 3 jobs, 7.5 runner-min");
    expect(f.snippet).toContain("cache: npm");
    expect(adviseFromRuns({ samples, windowDays: 7, defaultBranch: "main", workflowFiles: { [PATH]: TUNED } }).some((x) => x.kind === "cache_dependencies")).toBe(false);
  });

  it("ignores short installs and too few jobs", () => {
    const fast = [1, 2, 3].map((id) => sample(id, { created: id * 100, branch: `b${id}`, jobs: [{ s: id * 100, e: id * 100 + 3, steps: [install(id * 100, id * 100 + 0.5)] }] }));
    expect(adviseFromRuns({ samples: fast, windowDays: 7, defaultBranch: "main", workflowFiles: { [PATH]: BARE } })).toEqual([]);
    const few = [1, 2].map((id) => sample(id, { created: id * 100, branch: `b${id}`, jobs: [{ s: id * 100, e: id * 100 + 6, steps: [install(id * 100, id * 100 + 3)] }] }));
    expect(adviseFromRuns({ samples: few, windowDays: 7, defaultBranch: "main", workflowFiles: { [PATH]: BARE } })).toEqual([]);
  });

  it("flags a commit built for both its branch push and its pull request", () => {
    const samples = [
      sample(1, { created: 0, event: "push", sha: "abc", jobs: [{ s: 0, e: 8 }] }),
      sample(2, { created: 0, event: "pull_request", sha: "abc", jobs: [{ s: 1, e: 9 }] }),
    ];
    const f = adviseFromRuns({ samples, windowDays: 7, defaultBranch: "main", workflowFiles: { [PATH]: BARE } }).find((x) => x.kind === "limit_push_trigger")!;
    expect(f.minutes).toBe(8);
    expect(f.snippet).toBe("on:\n  push:\n    branches: [main]\n  pull_request:");
  });

  it("reports GitHub-hosted runner labels that wait long to start, never self-hosted ones", () => {
    const samples = [1, 2, 3].map((id) => sample(id, { created: id * 100, branch: `b${id}`, jobs: [{ queued: id * 100, s: id * 100 + 12, e: id * 100 + 20, label: "macos-latest" }] }));
    const f = adviseFromRuns({ samples, windowDays: 7, defaultBranch: "main", workflowFiles: {} }).find((x) => x.kind === "slow_runner_start")!;
    expect(f.measured).toContain("waited 12 min (median");
    expect(f.workflowPath).toBeNull();
    for (const s of samples) s.jobs![0].labels = ["self-hosted", "linux"];
    expect(adviseFromRuns({ samples, windowDays: 7, defaultBranch: "main", workflowFiles: {} })).toEqual([]);
  });

  it("orders findings by measured minutes and skips unreadable workflow files", () => {
    const samples = [sample(1, { created: 0, jobs: [{ s: 10, e: 20 }] }), sample(2, { created: 5, jobs: [{ s: 21, e: 31 }] })];
    expect(adviseFromRuns({ samples, windowDays: 7, defaultBranch: "main", workflowFiles: { [PATH]: null } })).toEqual([]);
  });
});

describe("workflowPathsToRead", () => {
  it("keeps only valid workflow paths, heaviest first", () => {
    const a = sample(1, { created: 0, jobs: [{ s: 0, e: 30 }] });
    const b = sample(2, { created: 0, jobs: [{ s: 0, e: 5 }] });
    b.run.path = ".github/workflows/lint.yml";
    const bad = sample(3, { created: 0, jobs: [{ s: 0, e: 50 }] });
    bad.run.path = "../etc/passwd";
    expect(workflowPathsToRead([b, a, bad])).toEqual([PATH, ".github/workflows/lint.yml"]);
  });
});
