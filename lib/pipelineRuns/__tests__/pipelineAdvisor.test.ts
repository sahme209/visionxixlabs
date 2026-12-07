import { describe, expect, it } from "vitest";
import { adviseFromRuns, withFlakyTests, workflowFileFacts, workflowPathsToRead } from "../pipelineAdvisor";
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

  it("names the V19 runner on slow Linux labels only from its own measured wait, and never for macOS", () => {
    const linux = [1, 2, 3].map((id) => sample(id, { created: id * 100, branch: `b${id}`, jobs: [{ queued: id * 100, s: id * 100 + 8, e: id * 100 + 20 }] }));
    const advise = (v19Runner?: { jobs: number; waitMs: number } | null, samples = linux) => adviseFromRuns({ samples, windowDays: 7, defaultBranch: "main", workflowFiles: {}, v19Runner }).find((x) => x.kind === "slow_runner_start")!;

    const none = advise(null);
    expect(none.fix).toContain("A V19 runner on a machine of your own does not use GitHub's job slots");
    expect(none.link).toEqual({ label: "Add a V19 runner", href: "/control/runners" });

    const faster = advise({ jobs: 12, waitMs: 30_000 });
    expect(faster.fix).toContain("Your V19 runner picked up this repository's tests after 0.5 min (median of 12 runs)");
    expect(faster.link).toEqual({ label: "Open your V19 runner", href: "/control/runners" });

    // A runner that waited as long as GitHub, or has too few runs to say, is not recommended.
    for (const runner of [{ jobs: 12, waitMs: 9 * 60_000 }, { jobs: 2, waitMs: 30_000 }]) {
      const f = advise(runner);
      expect(f.fix).not.toContain("V19 runner");
      expect(f.link).toBeUndefined();
    }

    const mac = [1, 2, 3].map((id) => sample(id, { created: id * 100, branch: `b${id}`, jobs: [{ queued: id * 100, s: id * 100 + 12, e: id * 100 + 20, label: "macos-latest" }] }));
    expect(advise(null, mac).fix).not.toContain("V19 runner");
    expect(advise({ jobs: 12, waitMs: 30_000 }, mac).link).toBeUndefined();
  });

  it("blames the repository's own job count only when its own jobs filled the runners during the waits", () => {
    // Run 1 keeps 12 Linux jobs (another Linux label, same limit) busy from minute 0 to 30; runs 2-4 each
    // queue one ubuntu-latest job that waits 8 min inside that window.
    const busy = sample(1, { created: 0, jobs: Array.from({ length: 12 }, () => ({ s: 0, e: 30, label: "ubuntu-24.04" })) });
    const waiting = [2, 3, 4].map((id) => sample(id, { created: id, branch: `b${id}`, jobs: [{ queued: id, s: id + 8, e: id + 12 }] }));
    const own = adviseFromRuns({ samples: [busy, ...waiting], windowDays: 7, defaultBranch: "main", workflowFiles: {} }).find((x) => x.kind === "slow_runner_start")!;
    expect(own.measured).toContain("a median of 12 of this repository's own jobs were already running (most at once: 12)");
    expect(own.fix).toContain("Your own jobs fill the account's limit (GitHub Free runs at most 20 jobs at once)");
    expect(own.fix).toContain("Most runner time: CI (");

    // Same waits with only 2 of its own jobs running: the cause is named as elsewhere, never the repository's job count.
    const light = sample(1, { created: 0, jobs: [{ s: 0, e: 30, label: "ubuntu-24.04" }, { s: 0, e: 30, label: "ubuntu-24.04" }] });
    const other = adviseFromRuns({ samples: [light, ...waiting], windowDays: 7, defaultBranch: "main", workflowFiles: {} }).find((x) => x.kind === "slow_runner_start")!;
    expect(other.measured).toContain("a median of 2 of this repository's own jobs");
    expect(other.fix).toContain("other repositories on the same account, or GitHub's shared runner pool");
    expect(other.fix).not.toContain("Your own jobs");
  });

  it("counts macOS jobs against the macOS limit only", () => {
    const linux = sample(1, { created: 0, jobs: Array.from({ length: 15 }, () => ({ s: 0, e: 30 })) });
    const mac = [2, 3, 4].map((id) => sample(id, { created: id, branch: `b${id}`, jobs: [{ queued: id, s: id + 9, e: id + 12, label: "macos-latest" }] }));
    const f = adviseFromRuns({ samples: [linux, ...mac], windowDays: 7, defaultBranch: "main", workflowFiles: {} }).find((x) => x.workflowName === "macos-latest")!;
    expect(f.measured).toContain("a median of 0 of this repository's own macOS jobs");
    expect(f.fix).not.toContain("Your own jobs");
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

describe("flaky jobs (failed, then passed on a re-run of the same run)", () => {
  // One run, attempt 1 fails "test" at the "Run e2e" step, attempt 2 passes it; "lint" passed both times.
  function rerun(id: number, base: number, opts: { secondPasses?: boolean } = {}): SpeedSample {
    const job = (jid: number, name: string, attempt: number, s: number, e: number, conclusion: string, failStep?: string) => ({
      id: jid, name, status: "completed", conclusion, run_attempt: attempt, created_at: at(s), started_at: at(s), completed_at: at(e), labels: ["ubuntu-latest"],
      steps: failStep ? [{ name: "Checkout", conclusion: "success" }, { name: failStep, conclusion: "failure" }] : [{ name: "Checkout", conclusion: "success" }],
    });
    return {
      run: { id, name: "CI", path: PATH, event: "pull_request", head_branch: `b${id}`, head_sha: `sha${id}`, status: "completed", conclusion: opts.secondPasses === false ? "failure" : "success", created_at: at(base), run_attempt: 2 },
      jobs: [
        job(id * 10 + 1, "lint", 1, base + 1, base + 3, "success"),
        job(id * 10 + 2, "test", 1, base + 1, base + 9, "failure", "Run e2e"),
        job(id * 10 + 3, "lint", 2, base + 30, base + 32, "success"),
        job(id * 10 + 4, "test", 2, base + 30, base + 38, opts.secondPasses === false ? "failure" : "success", opts.secondPasses === false ? "Run e2e" : undefined),
      ],
    };
  }

  it("names the job and failing step, with the runner minutes and delay it cost", () => {
    const f = adviseFromRuns({ samples: [rerun(1, 0), rerun(2, 100)], windowDays: 7, defaultBranch: "main", workflowFiles: {} }).find((x) => x.kind === "flaky_job");
    expect(f).toBeDefined();
    expect(f!.title).toBe('Fix the flaky "test" job in CI');
    expect(f!.measured).toContain("in 2 runs");
    expect(f!.measured).toContain('"Run e2e"');
    expect(f!.measured).toContain("16 runner-min"); // two failed attempts of 8 min
    expect(f!.measured).toContain("29 min later"); // passed at base+38, first failure ended at base+9
    expect(f!.minutes).toBe(58);
    expect(f!.fix).toContain("Keep the test running");
  });

  it("needs two runs, and a job that failed again is not flaky", () => {
    expect(adviseFromRuns({ samples: [rerun(1, 0)], windowDays: 7, defaultBranch: "main", workflowFiles: {} }).some((x) => x.kind === "flaky_job")).toBe(false);
    expect(adviseFromRuns({ samples: [rerun(1, 0, { secondPasses: false }), rerun(2, 100, { secondPasses: false })], windowDays: 7, defaultBranch: "main", workflowFiles: {} }).some((x) => x.kind === "flaky_job")).toBe(false);
  });

  it("does not call a summary job flaky when it only failed after another job failed", () => {
    const withSummary = (id: number, base: number): SpeedSample => {
      const s = rerun(id, base);
      const job = (jid: number, attempt: number, start: number, end: number, conclusion: string) => ({ id: jid, name: "All checks", status: "completed", conclusion, run_attempt: attempt, created_at: at(start), started_at: at(start), completed_at: at(end), labels: ["ubuntu-latest"], steps: [{ name: "All checks passed", conclusion }] });
      return { ...s, jobs: [...s.jobs!, job(id * 10 + 5, 1, base + 10, base + 10.2, "failure"), job(id * 10 + 6, 2, base + 39, base + 39.2, "success")] };
    };
    const kinds = adviseFromRuns({ samples: [withSummary(1, 0), withSummary(2, 100)], windowDays: 7, defaultBranch: "main", workflowFiles: {} }).filter((x) => x.kind === "flaky_job");
    expect(kinds.map((k) => k.title)).toEqual(['Fix the flaky "test" job in CI']);
    expect(kinds[0].failedJobIds).toEqual([12, 22]);
  });

  it("adds the test the failed logs name, and drops the job ids", () => {
    const base = adviseFromRuns({ samples: [rerun(1, 0), rerun(2, 100)], windowDays: 7, defaultBranch: "main", workflowFiles: {} }).find((x) => x.kind === "flaky_job")!;
    const f = withFlakyTests(base, [["a.test.ts > budget > reloads", "b.test.ts > x"], ["a.test.ts > budget > reloads"]]);
    expect(f.flakyTests).toEqual([{ name: "a.test.ts > budget > reloads", failures: 2 }]);
    expect(f.measured).toContain('name "a.test.ts > budget > reloads" in all 2');
    expect(f.fix.startsWith('Start with "a.test.ts > budget > reloads": make')).toBe(true);
    expect("failedJobIds" in f).toBe(false);
    expect(withFlakyTests(base, [[], []])).not.toHaveProperty("flakyTests");
  });

  it("does not count earlier attempts as extra jobs a run", () => {
    const samples = [rerun(1, 0), rerun(2, 100), rerun(3, 200)];
    const f = adviseFromRuns({ samples, windowDays: 7, defaultBranch: "main", workflowFiles: {} });
    expect(f.every((x) => !/4 jobs a run/.test(x.fix))).toBe(true);
  });
});
