/**
 * Pipeline speed advisor (pure). Looks at a repository's workflow files next to the runs V19 just
 * measured and lists the changes that would make its pipeline faster or cheaper, each with what it
 * cost in the measured window and the exact YAML to add.
 *
 * A finding only appears when the measurement shows a real cost: a workflow without a
 * `concurrency` setting is only flagged when replaced runs of it actually ran. Nothing is projected.
 */

import { parse as parseYaml } from "yaml";
import { measureRun, measuredSpanDays, stat, type SpeedSample } from "./pipelineSpeed";
import type { ProviderRun } from "./runGraph";

export type AdvisorFindingKind = "add_concurrency" | "cache_dependencies" | "limit_push_trigger" | "slow_runner_start" | "flaky_job";

export interface AdvisorFinding {
  kind: AdvisorFindingKind;
  workflowName: string;
  /** .github/workflows/… when known; null for runner findings that span workflows. */
  workflowPath: string | null;
  title: string;
  /** What was measured, in one sentence. */
  measured: string;
  /** What to change, in one sentence. */
  fix: string;
  /** YAML to add or change; null when the fix is not a YAML edit. */
  snippet: string | null;
  /** flaky_job only: tests the failed attempts' logs named, with how many of those logs named each. */
  flakyTests?: Array<{ name: string; failures: number }>;
  /** flaky_job only, used by the reader to fetch logs and then removed: job ids of the failed attempts. */
  failedJobIds?: number[];
  /** Where in V19 the fix is made, when it is not a workflow file (cockpit path). */
  link?: { label: string; href: string };
  /** Runner minutes (minutes waited for slow_runner_start, minutes results came later for flaky_job) in the window; used for ordering. */
  minutes: number;
}

export interface WorkflowFileFacts {
  hasConcurrency: boolean;
  /** Any dependency cache: actions/cache, setup-* with `cache:`, setup-go (caches by default), ruby bundler-cache. */
  hasCache: boolean;
  /** First setup action seen, to pick the right cache line. */
  setupAction: "node" | "python" | "java" | "dotnet" | "ruby" | null;
  /** Triggers on push to any branch (no branch filter, or a filter beyond the default branch) and on pull_request. */
  pushAndPullRequest: boolean;
}

const INSTALL_STEP = /\b(npm (ci|install|i)|pnpm (i|install)|yarn( install)?$|yarn install|bun install|pip install|poetry install|uv sync|bundle install|composer install|go mod download|dotnet restore|mvn (-B )?(dependency|install)|gradle.*dependencies|install dependencies|install deps)\b/i;
const MIN_INSTALL_MINUTES = 1;
const MIN_RUNNER_WAIT_MINUTES = 5;
const MIN_JOBS = 3;
/** A job is called flaky once it failed and then passed on a re-run of the same run this many times. */
const MIN_FLAKY_RUNS = 2;
/**
 * Own-load rule for slow_runner_start: when, halfway through the typical wait, this repository alone
 * already ran this many jobs of the same runner family, the wait is attributed to the repository's
 * own job count. 10 is half of GitHub Free's limit of 20 concurrent jobs (macOS: 5, so 3).
 */
const OWN_LOAD_JOBS = 10;
const OWN_LOAD_MACOS_JOBS = 3;

const ms = (s: string | null | undefined): number | null => {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
};
const round1 = (n: number) => Math.round(n * 10) / 10;
const median = (v: number[]) => stat(v)?.median ?? 0;
const fmt = (n: number) => (n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString("en-US"));

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);

/** Reads the parts of a workflow file the advisor needs; null when it isn't a readable workflow. */
export function workflowFileFacts(yamlText: string, defaultBranch: string | null): WorkflowFileFacts | null {
  let doc: unknown;
  try { doc = parseYaml(yamlText, { maxAliasCount: 50 }); } catch { return null; }
  const root = obj(doc);
  if (!root) return null;
  const jobs = obj(root.jobs);
  if (!jobs) return null;

  let hasCache = false;
  let setupAction: WorkflowFileFacts["setupAction"] = null;
  for (const job of Object.values(jobs)) {
    const steps = obj(job)?.steps;
    if (!Array.isArray(steps)) continue;
    for (const raw of steps) {
      const step = obj(raw);
      const uses = typeof step?.uses === "string" ? step.uses.toLowerCase() : "";
      const withs = obj(step?.with) ?? {};
      if (!uses) continue;
      if (uses.startsWith("actions/cache")) hasCache = true;
      const m = /^actions\/setup-(node|python|java|dotnet|go)@/.exec(uses) ?? (uses.startsWith("ruby/setup-ruby@") ? [uses, "ruby"] : null);
      if (!m) continue;
      if (m[1] === "go") { hasCache = true; continue; }
      setupAction ??= m[1] as WorkflowFileFacts["setupAction"];
      if (withs.cache !== undefined && withs.cache !== false && withs.cache !== "") hasCache = true;
      if (withs["bundler-cache"] === true || withs["bundler-cache"] === "true") hasCache = true;
    }
  }

  // `on` parses as the key "on" (YAML 1.2), but some files quote it or use `true`.
  const on = root.on ?? root["true"];
  const events: Record<string, unknown> = typeof on === "string" ? { [on]: null }
    : Array.isArray(on) ? Object.fromEntries(on.filter((e): e is string => typeof e === "string").map((e) => [e, null]))
    : obj(on) ?? {};
  const hasPr = "pull_request" in events || "pull_request_target" in events;
  let pushAll = false;
  if ("push" in events) {
    const push = obj(events.push);
    const branches = push?.branches;
    if (!push || (branches === undefined && push["branches-ignore"] === undefined && push.tags === undefined)) pushAll = true;
    else if (Array.isArray(branches)) pushAll = branches.some((b) => typeof b === "string" && b !== defaultBranch && !/^(release|v?\d)/i.test(b));
    else if (push["branches-ignore"] !== undefined) pushAll = true;
  }

  return { hasConcurrency: root.concurrency !== undefined, hasCache, setupAction, pushAndPullRequest: hasPr && pushAll };
}

function cacheSnippet(setup: WorkflowFileFacts["setupAction"]): string {
  switch (setup) {
    case "node": return "- uses: actions/setup-node@v4\n  with:\n    node-version: 24\n    cache: npm   # or pnpm / yarn";
    case "python": return "- uses: actions/setup-python@v5\n  with:\n    python-version: '3.12'\n    cache: pip   # or poetry / pipenv";
    case "java": return "- uses: actions/setup-java@v4\n  with:\n    distribution: temurin\n    java-version: 21\n    cache: maven   # or gradle / sbt";
    case "dotnet": return "- uses: actions/setup-dotnet@v4\n  with:\n    cache: true";
    case "ruby": return "- uses: ruby/setup-ruby@v1\n  with:\n    bundler-cache: true";
    default: return "- uses: actions/cache@v4\n  with:\n    path: <your dependency folder>\n    key: deps-${{ runner.os }}-${{ hashFiles('<your lock file>') }}";
  }
}

export const ADVISOR_CONCURRENCY_SNIPPET = `concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: \${{ github.event_name == 'pull_request' }}`;

function lineKey(run: ProviderRun): string | null {
  if (!run.event || !["push", "pull_request", "pull_request_target"].includes(run.event) || !run.head_branch) return null;
  return `${run.path ?? run.name ?? ""}\u0000${run.head_branch}\u0000${run.event}`;
}

/** Jobs read with filter=all include earlier attempts; most checks only look at the run's final attempt. */
const isLatestAttempt = (run: ProviderRun, job: { run_attempt?: number }) => job.run_attempt === undefined || job.run_attempt === (run.run_attempt ?? 1);

export function adviseFromRuns(input: {
  samples: SpeedSample[];
  windowDays: number;
  defaultBranch: string | null;
  /** Workflow file text by path (.github/workflows/…); missing or null = not readable. */
  workflowFiles: Record<string, string | null>;
  /** This repository's passing test runs on its V19 runner in the same window (median wait for the runner), when it has any. */
  v19Runner?: { jobs: number; waitMs: number } | null;
}): AdvisorFinding[] {
  const { samples, defaultBranch } = input;
  // Rates use the days the measured runs actually cover (at least 1), not the whole window.
  const spanDays = Math.min(input.windowDays > 0 ? input.windowDays : Infinity, measuredSpanDays(samples));
  const days = Math.max(1, spanDays);
  const measured = new Map(samples.map((s) => [s.run.id, measureRun(s)] as const).filter((e): e is [number, NonNullable<ReturnType<typeof measureRun>>] => e[1] !== null));
  const nameOf = new Map<string, string>();
  for (const { run } of samples) if (run.path) nameOf.set(run.path, run.name ?? run.path);

  // Replaced runs that ran anyway, per workflow file (same rule as the speed summary).
  const replaced = new Map<string, { runs: number; minutes: number }>();
  const lines = new Map<string, ProviderRun[]>();
  for (const { run } of samples) { const k = lineKey(run); if (k) lines.set(k, [...(lines.get(k) ?? []), run]); }
  for (const runs of lines.values()) {
    runs.sort((a, b) => (ms(a.created_at) ?? 0) - (ms(b.created_at) ?? 0) || a.id - b.id);
    runs.forEach((run, i) => {
      const m = measured.get(run.id);
      if (!m || !run.path || !runs.slice(i + 1).some((n) => (ms(n.created_at) ?? Infinity) < m.firstStart)) return;
      const cur = replaced.get(run.path) ?? { runs: 0, minutes: 0 };
      replaced.set(run.path, { runs: cur.runs + 1, minutes: cur.minutes + m.runnerMinutes });
    });
  }

  // The same commit built twice by the same workflow through a push and a pull request.
  const repeats = new Map<string, { runs: number; minutes: number }>();
  const byCommit = new Map<string, Array<{ run: ProviderRun; first: number; minutes: number }>>();
  for (const { run } of samples) {
    const m = measured.get(run.id);
    if (!m || !run.path || !run.head_sha || !["push", "pull_request", "pull_request_target"].includes(run.event ?? "")) continue;
    const k = `${run.path}\u0000${run.head_sha}`;
    byCommit.set(k, [...(byCommit.get(k) ?? []), { run, first: m.firstStart, minutes: m.runnerMinutes }]);
  }
  for (const group of byCommit.values()) {
    if (group.length < 2 || new Set(group.map((g) => g.run.event)).size < 2) continue;
    group.sort((a, b) => a.first - b.first);
    const path = group[0].run.path!;
    const cur = repeats.get(path) ?? { runs: 0, minutes: 0 };
    repeats.set(path, { runs: cur.runs + group.length - 1, minutes: cur.minutes + group.slice(1).reduce((s, g) => s + g.minutes, 0) });
  }

  // Dependency install steps per workflow file, and how long jobs waited for a runner per label.
  const installs = new Map<string, number[]>();
  const runnerWaits = new Map<string, Array<{ created: number; started: number }>>();
  // Every job interval this repository ran on GitHub-hosted runners, by family (macOS has its own limit).
  const running: Array<{ s: number; e: number; mac: boolean }> = [];
  // Jobs per run and runner minutes per workflow, to name where the load comes from.
  const load = new Map<string, { name: string; jobs: number[]; minutes: number }>();
  for (const { run, jobs } of samples) {
    if (!measured.has(run.id) || !jobs) continue;
    let ran = 0, ranMinutes = 0;
    for (const job of jobs) {
      if (job.conclusion === "skipped" || !isLatestAttempt(run, job)) continue;
      const created = ms(job.created_at), started = ms(job.started_at), completed = ms(job.completed_at);
      const label = job.labels?.[0];
      const hosted = !job.labels?.includes("self-hosted");
      // Self-hosted runners wait for the customer's own machines; only GitHub-hosted labels are advised on.
      if (label && created !== null && started !== null && started >= created && hosted) {
        runnerWaits.set(label, [...(runnerWaits.get(label) ?? []), { created, started }]);
      }
      if (hosted && started !== null && completed !== null && completed > started) {
        running.push({ s: started, e: completed, mac: /macos/i.test(label ?? "") });
        ran++; ranMinutes += (completed - started) / 60_000;
      }
      if (!run.path) continue;
      for (const step of job.steps ?? []) {
        const s = ms(step.started_at), e = ms(step.completed_at);
        if (s === null || e === null || e < s || !INSTALL_STEP.test(step.name)) continue;
        installs.set(run.path, [...(installs.get(run.path) ?? []), (e - s) / 60_000]);
      }
    }
    if (run.path && ran > 0) {
      const cur = load.get(run.path) ?? { name: run.name ?? run.path, jobs: [], minutes: 0 };
      load.set(run.path, { name: cur.name, jobs: [...cur.jobs, ran], minutes: cur.minutes + ranMinutes });
    }
  }

  // Jobs that failed and then passed when the same run was re-run: same commit, same code.
  const flaky = new Map<string, { workflowName: string; path: string | null; job: string; runs: number; failedMinutes: number; delays: number[]; steps: Map<string, number>; jobIds: number[] }>();
  for (const { run, jobs } of samples) {
    const latest = run.run_attempt ?? 1;
    if (latest < 2 || run.status !== "completed" || !jobs) continue;
    const failedEarlier = (name: string) => jobs.filter((j) => j.name === name && j.run_attempt !== undefined && j.run_attempt < latest && j.conclusion === "failure");
    const flipped = jobs.filter((j) => j.run_attempt === latest && j.conclusion === "success" && failedEarlier(j.name).length > 0);
    for (const final of flipped) {
      const done = ms(final.completed_at);
      const failed = failedEarlier(final.name);
      // A job that only failed because an earlier job of the same attempt failed (a summary or
      // "needs" job) is not flaky itself: the other job's failure had finished before it started.
      const downstream = failed.every((f) => flipped.some((o) => o !== final && failedEarlier(o.name).some((of) => of.run_attempt === f.run_attempt && (ms(of.completed_at) ?? Infinity) <= (ms(f.started_at) ?? -Infinity))));
      if (done === null || !failed.length || downstream) continue;
      const failedEnds = failed.map((j) => ms(j.completed_at)).filter((t): t is number => t !== null && t <= done);
      if (!failedEnds.length) continue;
      const key = `${run.path ?? run.name ?? ""}\u0000${final.name}`;
      const cur = flaky.get(key) ?? { workflowName: run.name ?? run.path ?? "workflow", path: run.path ?? null, job: final.name, runs: 0, failedMinutes: 0, delays: [] as number[], steps: new Map<string, number>(), jobIds: [] as number[] };
      cur.runs++;
      cur.delays.push((done - Math.min(...failedEnds)) / 60_000);
      for (const j of failed) {
        const s0 = ms(j.started_at), e0 = ms(j.completed_at);
        if (s0 !== null && e0 !== null && e0 >= s0) cur.failedMinutes += (e0 - s0) / 60_000;
        cur.jobIds.push(j.id);
        const step = j.steps?.find((st) => st.conclusion === "failure")?.name;
        if (step) cur.steps.set(step, (cur.steps.get(step) ?? 0) + 1);
      }
      flaky.set(key, cur);
    }
  }

  const findings: AdvisorFinding[] = [];
  for (const f of flaky.values()) {
    if (f.runs < MIN_FLAKY_RUNS) continue;
    const step = [...f.steps.entries()].sort((a, b) => b[1] - a[1])[0];
    const lost = f.delays.reduce((a, b) => a + b, 0);
    findings.push({
      kind: "flaky_job", workflowName: f.workflowName, workflowPath: f.path,
      title: `Fix the flaky "${f.job}" job in ${f.workflowName}`,
      measured: `"${f.job}" failed and then passed on a re-run of the same commit in ${f.runs} runs${step ? ` (failing step most often: "${step[0]}")` : ""}. The failed attempts used ${fmt(f.failedMinutes)} runner-min, and results came ${fmt(median(f.delays))} min later (median) than a first-time pass.`,
      fix: `Make ${step ? `"${step[0]}"` : "that job"} deterministic: wait for services to be ready instead of sleeping, pin tool and dependency versions, and give network calls a retry. Keep the test running; V19 keeps counting it here until it stops failing.`,
      snippet: null,
      failedJobIds: f.jobIds.slice(-3),
      minutes: round1(lost),
    });
  }
  const perDay = (n: number) => spanDays >= 1 ? `${fmt(n / days)} runner-min a day` : `in runs from the last ${fmt(spanDays * 24)} hours`;
  for (const [path, text] of Object.entries(input.workflowFiles)) {
    const facts = text ? workflowFileFacts(text, defaultBranch) : null;
    if (!facts) continue;
    const name = nameOf.get(path) ?? path;

    const r = replaced.get(path);
    if (!facts.hasConcurrency && r && r.minutes > 0) {
      findings.push({
        kind: "add_concurrency", workflowName: name, workflowPath: path,
        title: `Stop replaced ${name} runs`,
        measured: `${r.runs} ${name} run${r.runs === 1 ? "" : "s"} had already been replaced by a newer push before they started, and still used ${fmt(r.minutes)} runner-min (${perDay(r.minutes)}).`,
        fix: `Add a concurrency group at the top of ${path} so a newer pull request push replaces the older run; runs on ${defaultBranch ?? "your default branch"} still all finish.`,
        snippet: ADVISOR_CONCURRENCY_SNIPPET,
        minutes: round1(r.minutes),
      });
    }

    const inst = installs.get(path);
    const instStat = inst ? stat(inst) : null;
    if (!facts.hasCache && instStat && instStat.count >= MIN_JOBS && instStat.median >= MIN_INSTALL_MINUTES) {
      const total = inst!.reduce((s, v) => s + v, 0);
      findings.push({
        kind: "cache_dependencies", workflowName: name, workflowPath: path,
        title: `Cache dependencies in ${name}`,
        measured: `Installing dependencies took ${fmt(instStat.median)} min (median) in ${instStat.count} jobs, ${fmt(total)} runner-min in total, and ${path} has no dependency cache.`,
        fix: "Turn on the dependency cache in the setup step so repeat installs reuse downloaded packages.",
        snippet: cacheSnippet(facts.setupAction),
        minutes: round1(total),
      });
    }

    const rep = repeats.get(path);
    if (facts.pushAndPullRequest && rep && rep.minutes > 0) {
      const branch = defaultBranch ?? "main";
      findings.push({
        kind: "limit_push_trigger", workflowName: name, workflowPath: path,
        title: `Build each commit once in ${name}`,
        measured: `${rep.runs} commit${rep.runs === 1 ? " was" : "s were"} built twice, once for the branch push and once for its pull request, using ${fmt(rep.minutes)} extra runner-min.`,
        fix: `Run ${name} on pushes to ${branch} only and on pull requests, so a pull request branch is built once.`,
        snippet: `on:\n  push:\n    branches: [${branch}]\n  pull_request:`,
        minutes: round1(rep.minutes),
      });
    }
  }

  const runningAt = (t: number, mac: boolean) => running.filter((j) => j.mac === mac && j.s <= t && t < j.e).length;
  const heaviest = [...load.values()].sort((a, b) => b.minutes - a.minutes).slice(0, 2)
    .map((w) => `${w.name} (${Math.round(median(w.jobs))} jobs a run)`);
  for (const [label, entries] of runnerWaits) {
    const s = stat(entries.map((w) => (w.started - w.created) / 60_000));
    if (!s || s.count < MIN_JOBS || s.median < MIN_RUNNER_WAIT_MINUTES) continue;
    const mac = /macos/i.test(label);
    // How many of this repository's own jobs were running halfway through each wait of a minute or more.
    const busy = entries.filter((w) => w.started - w.created >= 60_000)
      .map((w) => runningAt((w.created + w.started) / 2, mac));
    const busyMedian = busy.length ? median(busy) : 0;
    const ownLoad = busy.length > 0 && busyMedian >= (mac ? OWN_LOAD_MACOS_JOBS : OWN_LOAD_JOBS);
    const loadSentence = busy.length
      ? ` While they waited, a median of ${Math.round(busyMedian)} of this repository's own ${mac ? "macOS " : ""}jobs were already running (most at once: ${Math.max(...busy)}).`
      : "";
    // A V19 runner takes Linux jobs only. It is named with its own measured wait when it has one that
    // is shorter than GitHub's; without any runner yet, the finding only points at where to add one.
    const linux = !mac && !/windows/i.test(label);
    const runner = input.v19Runner ?? null;
    const runnerWait = runner ? runner.waitMs / 60_000 : null;
    const runnerFaster = linux && runner !== null && runner.jobs >= MIN_JOBS && runnerWait! < s.median;
    const runnerSentence = runnerFaster
      ? ` Your V19 runner picked up this repository's tests after ${runnerWait! < 0.1 ? "under 0.1" : fmt(runnerWait!)} min (median of ${runner!.jobs} runs) in the same period, so the slowest-starting Linux jobs are the ones to move there.`
      : linux && !runner
        ? " A V19 runner on a machine of your own does not use GitHub's job slots; add one in the cockpit under Runners to take the slowest-starting Linux jobs."
        : "";
    findings.push({
      kind: "slow_runner_start", workflowName: label, workflowPath: null,
      title: `Jobs on ${label} wait for a runner`,
      measured: `Jobs on ${label} waited ${fmt(s.median)} min (median, ${fmt(s.p90)} min at p90) for a GitHub runner to pick them up, across ${s.count} jobs.${loadSentence}`,
      fix: (ownLoad
        ? `Your own jobs fill the account's limit (GitHub Free runs at most ${mac ? 5 : 20} ${mac ? "macOS " : ""}jobs at once), so run fewer jobs per run: fold short jobs into longer ones, trim matrix legs that rarely fail, and cancel replaced runs.${heaviest.length ? ` Most runner time: ${heaviest.join(", ")}.` : ""}`
        : "Few of this repository's jobs were running while these waited, so the queue is likely jobs from other repositories on the same account, or GitHub's shared runner pool. Check the account's other repositories, or use larger or self-hosted runners for the slowest-starting jobs.") + runnerSentence,
      ...(runnerSentence ? { link: { label: runnerFaster ? "Open your V19 runner" : "Add a V19 runner", href: "/control/runners" } } : {}),
      snippet: null,
      minutes: round1(entries.reduce((a, w) => a + (w.started - w.created) / 60_000, 0)),
    });
  }

  return findings.sort((a, b) => b.minutes - a.minutes).slice(0, 8);
}

/** Workflow files worth reading: the ones with the most measured runner time (valid paths only). */
export function workflowPathsToRead(samples: SpeedSample[], limit = 8): string[] {
  const minutes = new Map<string, number>();
  for (const s of samples) {
    const p = s.run.path;
    if (!p || !/^\.github\/workflows\/[A-Za-z0-9._/-]+\.ya?ml$/.test(p) || p.includes("..")) continue;
    const m = measureRun(s);
    minutes.set(p, (minutes.get(p) ?? 0) + (m?.runnerMinutes ?? 0));
  }
  return [...minutes.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([p]) => p);
}

/**
 * Adds the failing test names from the failed attempts' logs to a flaky_job finding. A test counts
 * once per log; tests named in at least two logs (or the only log) are listed, most frequent first.
 */
export function withFlakyTests(finding: AdvisorFinding, testsPerLog: string[][]): AdvisorFinding {
  const { failedJobIds: _ids, ...rest } = finding;
  const logs = testsPerLog.filter((t) => t.length > 0);
  if (finding.kind !== "flaky_job" || !logs.length) return rest;
  const counts = new Map<string, number>();
  for (const names of logs) for (const n of new Set(names)) counts.set(n, (counts.get(n) ?? 0) + 1);
  const min = logs.length > 1 ? 2 : 1;
  const tests = [...counts.entries()].filter(([, c]) => c >= min).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([name, failures]) => ({ name, failures }));
  if (!tests.length) return rest;
  const top = tests[0];
  return {
    ...rest,
    flakyTests: tests,
    measured: `${rest.measured} The failed attempts' logs name "${top.name}" ${top.failures === logs.length ? (logs.length === 1 ? "as the failing test" : `in all ${logs.length}`) : `in ${top.failures} of ${logs.length}`}.`,
    fix: `Start with "${top.name}": ${rest.fix.charAt(0).toLowerCase()}${rest.fix.slice(1)}`,
  };
}
