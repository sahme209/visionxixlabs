/**
 * V19 Runner: pure rules for test jobs that run on a workspace's own server instead of GitHub Actions.
 *
 * A repository opts in with `.v19/ci.json` at the commit being tested:
 *   { "image": "node:24-bookworm", "timeoutMinutes": 40, "packages": ["jq"], "steps": [{ "name": "Install", "run": "npm ci" }, ...] }
 * V19 queues one job per commit (pull request heads from the same repository, and pushes to the default branch).
 * A runner (the V19 pull agent in CI mode) claims it, runs the steps in a locked-down container and reports back.
 * V19 posts the result as the commit status `v19/tests`, which the V19 merge check reads like any other test.
 *
 * No I/O here.
 */

export const CI_CONTEXT = "v19/tests";
export const CI_PIPELINE_PATH = ".v19/ci.json";
export const CI_DEFAULT_IMAGE = "node:24-bookworm";
export const CI_MAX_STEPS = 20;
export const CI_MAX_RUN_CHARS = 4000;
export const CI_MAX_TIMEOUT_MINUTES = 60;
export const CI_DEFAULT_TIMEOUT_MINUTES = 40;
/** How long a runner may go silent on a running job before V19 gives up on it. */
export const CI_LEASE_MS = 3 * 60_000;
/** A queued job no runner picks up within this time is cancelled (its status says why). */
export const CI_QUEUE_EXPIRY_MS = 6 * 60 * 60_000;
export const CI_LOG_TAIL_CHARS = 200_000;

/**
 * Official Node.js images on Debian only. They carry the `node` user (uid 1000) and `runuser`, which the runner
 * uses to drop root before any repository code runs. Alpine variants have neither, so they are refused.
 */
const IMAGE_RE = /^node:(?:\d{1,2}(?:\.\d{1,3}){0,2}|lts|current)(?:-(?:bookworm|bullseye|trixie)(?:-slim)?)?(?:@sha256:[0-9a-f]{64})?$/;
const STEP_NAME_RE = /^[^\u0000-\u001f]{1,80}$/;
const ENV_KEY_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const RESERVED_ENV = new Set(["HOME", "PATH", "USER", "V19_JOB", "CI", "SHLVL", "PACKAGES", "STEP_COUNT"]);
/** Debian package names, installed with apt before the first step (as root, before any repository code runs). */
const PACKAGE_RE = /^[a-z0-9][a-z0-9+.-]{1,62}$/;
export const CI_MAX_PACKAGES = 20;

export type CiJobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled" | "timed_out";
export const CI_FINAL: readonly CiJobStatus[] = ["succeeded", "failed", "cancelled", "timed_out"];

export interface CiStep { name: string; run: string; timeoutMinutes: number }
export interface CiPipeline {
  image: string; timeoutMinutes: number; env: Record<string, string>; packages: string[]; steps: CiStep[];
  /**
   * V19 Secrets the job needs, by name. Given only to default-branch pushes (never to pull requests, whose code
   * isn't reviewed yet) and only secrets shared by every environment: tests never receive production values.
   */
  secrets?: string[];
  /** Only deploy processes say "windows" (lib/runnerDeploy/windowsSteps.ts): steps then run as PowerShell on a Windows runner, no container. Absent means Linux. */
  os?: "windows";
}

export type CiPipelineError = "pipeline_invalid_os" | "pipeline_not_json" | "pipeline_invalid_image" | "pipeline_no_steps" | "pipeline_too_many_steps" | "pipeline_invalid_step" | "pipeline_invalid_env" | "pipeline_invalid_timeout" | "pipeline_invalid_packages" | "pipeline_invalid_secrets";

function minutes(value: unknown, fallback: number): number | null {
  if (value === undefined) return fallback;
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= CI_MAX_TIMEOUT_MINUTES ? value : null;
}

/** Parse `.v19/ci.json`. Secrets are never accepted here: env values are plain configuration in the repository. */
export function parsePipeline(text: string): { ok: true; pipeline: CiPipeline } | { ok: false; error: CiPipelineError } {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: "pipeline_not_json" }; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "pipeline_not_json" };
  const input = raw as Record<string, unknown>;
  const image = input.image === undefined ? CI_DEFAULT_IMAGE : input.image;
  if (typeof image !== "string" || !IMAGE_RE.test(image)) return { ok: false, error: "pipeline_invalid_image" };
  if (input.os !== undefined && input.os !== "linux" && input.os !== "windows") return { ok: false, error: "pipeline_invalid_os" };
  const timeoutMinutes = minutes(input.timeoutMinutes, CI_DEFAULT_TIMEOUT_MINUTES);
  if (timeoutMinutes === null) return { ok: false, error: "pipeline_invalid_timeout" };
  const env: Record<string, string> = {};
  if (input.env !== undefined) {
    if (!input.env || typeof input.env !== "object" || Array.isArray(input.env)) return { ok: false, error: "pipeline_invalid_env" };
    const entries = Object.entries(input.env as Record<string, unknown>);
    if (entries.length > 30) return { ok: false, error: "pipeline_invalid_env" };
    for (const [key, value] of entries) {
      if (!ENV_KEY_RE.test(key) || RESERVED_ENV.has(key) || key.startsWith("STEP_") || typeof value !== "string" || value.length > 500 || /[\u0000\n\r]/.test(value)) return { ok: false, error: "pipeline_invalid_env" };
      env[key] = value;
    }
  }
  const packages: string[] = [];
  if (input.packages !== undefined) {
    if (!Array.isArray(input.packages) || input.packages.length > CI_MAX_PACKAGES) return { ok: false, error: "pipeline_invalid_packages" };
    for (const name of input.packages) {
      if (typeof name !== "string" || !PACKAGE_RE.test(name)) return { ok: false, error: "pipeline_invalid_packages" };
      if (!packages.includes(name)) packages.push(name);
    }
  }
  if (!Array.isArray(input.steps) || input.steps.length === 0) return { ok: false, error: "pipeline_no_steps" };
  if (input.steps.length > CI_MAX_STEPS) return { ok: false, error: "pipeline_too_many_steps" };
  const steps: CiStep[] = [];
  for (const item of input.steps as unknown[]) {
    if (!item || typeof item !== "object") return { ok: false, error: "pipeline_invalid_step" };
    const step = item as Record<string, unknown>;
    const stepTimeout = minutes(step.timeoutMinutes, timeoutMinutes);
    if (typeof step.name !== "string" || !STEP_NAME_RE.test(step.name) || typeof step.run !== "string" || !step.run.trim() || step.run.length > CI_MAX_RUN_CHARS || step.run.includes("\u0000") || stepTimeout === null) {
      return { ok: false, error: stepTimeout === null ? "pipeline_invalid_timeout" : "pipeline_invalid_step" };
    }
    steps.push({ name: step.name, run: step.run, timeoutMinutes: Math.min(stepTimeout, timeoutMinutes) });
  }
  const secrets: string[] = [];
  if (input.secrets !== undefined) {
    if (!Array.isArray(input.secrets) || input.secrets.length > 20) return { ok: false, error: "pipeline_invalid_secrets" };
    for (const raw of input.secrets) {
      const secretName = typeof raw === "string" ? raw.trim().toLowerCase() : "";
      if (!/^[a-z0-9][a-z0-9._-]{0,62}$/.test(secretName)) return { ok: false, error: "pipeline_invalid_secrets" };
      if (!secrets.includes(secretName)) secrets.push(secretName);
    }
  }
  return { ok: true, pipeline: { image, timeoutMinutes, env, packages, steps, ...(secrets.length ? { secrets } : {}), ...(input.os === "windows" ? { os: "windows" as const } : {}) } };
}

export interface CiTarget { owner: string; name: string; commitSha: string; ref: string; prNumber: number | null; event: "pull_request" | "push" }

const SEGMENT_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const SHA_RE = /^[0-9a-f]{40}$/;

/**
 * Which commit a GitHub delivery asks V19 to test. Pull requests only from branches of the same repository:
 * a fork's code never runs on the workspace's runner. Pushes only to the default branch.
 */
export function ciTarget(eventKind: string, payload: unknown): CiTarget | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, any>;
  const repo = p.repository;
  const owner = repo?.owner?.login, name = repo?.name;
  if (typeof owner !== "string" || typeof name !== "string" || !SEGMENT_RE.test(owner) || !SEGMENT_RE.test(name)) return null;
  if (eventKind === "pull_request") {
    if (!["opened", "reopened", "synchronize", "ready_for_review"].includes(p.action)) return null;
    const pr = p.pull_request;
    const sha = pr?.head?.sha;
    if (!pr || pr.state !== "open" || typeof sha !== "string" || !SHA_RE.test(sha) || !Number.isSafeInteger(pr.number)) return null;
    if (pr.head?.repo?.full_name !== repo.full_name || pr.base?.repo?.full_name !== repo.full_name) return null;
    const ref = typeof pr.head?.ref === "string" ? pr.head.ref.slice(0, 255) : "";
    return { owner, name, commitSha: sha, ref, prNumber: pr.number, event: "pull_request" };
  }
  if (eventKind === "push") {
    const defaultBranch = repo?.default_branch;
    const sha = p.after;
    if (p.deleted || typeof defaultBranch !== "string" || p.ref !== `refs/heads/${defaultBranch}` || typeof sha !== "string" || !SHA_RE.test(sha) || /^0+$/.test(sha)) return null;
    return { owner, name, commitSha: sha, ref: defaultBranch, prNumber: null, event: "push" };
  }
  return null;
}

/** The commit status V19 writes for a job. */
export function ciStatusFor(status: CiJobStatus, durationMs: number | null, detail?: string | null): { state: "pending" | "success" | "failure" | "error"; description: string } {
  const took = durationMs !== null ? ` in ${formatDuration(durationMs)}` : "";
  switch (status) {
    case "queued": return { state: "pending", description: "Waiting for a V19 runner" };
    case "running": return { state: "pending", description: "Running on a V19 runner" };
    case "succeeded": return { state: "success", description: `Passed on a V19 runner${took}` };
    case "failed": return { state: "failure", description: clip(`Failed${detail ? `: ${detail}` : ""}${took}`) };
    case "timed_out": return { state: "failure", description: clip(`Timed out${detail ? `: ${detail}` : ""}${took}`) };
    case "cancelled": return { state: "error", description: clip(`Cancelled${detail ? `: ${detail}` : ""}`) };
  }
}

function clip(text: string): string { return text.length > 140 ? `${text.slice(0, 137)}...` : text; }

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60), s = seconds % 60;
  if (m < 60) return s ? `${m}m ${s}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

/**
 * Speed against GitHub Actions for the same commit: V19's wall time from queued to finished against the
 * GitHub workflow run's wall time from created to last updated (both include waiting for a machine).
 */
export function speedComparison(v19Ms: number | null, githubMs: number | null): { label: string; faster: boolean } | null {
  if (!v19Ms || !githubMs || v19Ms <= 0 || githubMs <= 0) return null;
  if (githubMs >= v19Ms) {
    const ratio = githubMs / v19Ms;
    return { faster: true, label: ratio >= 1.1 ? `${ratio.toFixed(1)}× faster than GitHub (${formatDuration(githubMs)})` : `About as fast as GitHub (${formatDuration(githubMs)})` };
  }
  const ratio = v19Ms / githubMs;
  return { faster: false, label: ratio >= 1.1 ? `${ratio.toFixed(1)}× slower than GitHub (${formatDuration(githubMs)})` : `About as fast as GitHub (${formatDuration(githubMs)})` };
}

/**
 * The GitHub Actions run a V19 job is measured against: the slowest run that PASSED on the same commit, from
 * created to last updated. Only when GitHub finished its own work on that commit: if any run there was cancelled,
 * failed or timed out, GitHub did less than V19 did, and the time of what is left is not a fair yardstick (on a
 * busy default branch the test run is often replaced after a minute while a small workflow passes). Skipped runs
 * did nothing and are ignored. No fair yardstick means no comparison.
 */
export function githubYardstick(runs: ReadonlyArray<{ name?: string; status?: string; conclusion?: string | null; created_at?: string; updated_at?: string }>): { name: string; ms: number } | null {
  let best: { name: string; ms: number } | null = null;
  for (const run of runs) {
    if (run.status !== "completed") continue;
    if (run.conclusion === "skipped" || run.conclusion === "neutral") continue;
    if (run.conclusion !== "success") return null;
    if (!run.created_at || !run.updated_at) continue;
    const ms = Date.parse(run.updated_at) - Date.parse(run.created_at);
    if (Number.isFinite(ms) && ms > 0 && (!best || ms > best.ms)) best = { name: String(run.name ?? "workflow").slice(0, 100), ms };
  }
  return best;
}

/** Why V19 cancelled a job by itself when the pull request got a newer commit. */
export const CI_SUPERSEDED_REASON = "superseded_by_newer_commit";

/**
 * Jobs a new pull request head makes pointless: unfinished jobs of the same pull request on an older commit.
 * One runner takes one job at a time, so testing a head nobody can merge any more only makes the next result late.
 * Pushes to the default branch are never superseded: every commit on it keeps its own result.
 */
export function supersededJobs<T extends { prNumber: number | null; event: string; commitSha: string; status: string }>(target: Pick<CiTarget, "event" | "prNumber" | "commitSha">, open: readonly T[]): T[] {
  if (target.event !== "pull_request" || target.prNumber === null) return [];
  return open.filter((job) => job.event === "pull_request" && job.prNumber === target.prNumber && job.commitSha !== target.commitSha && (job.status === "queued" || job.status === "running"));
}

/**
 * What a runner takes. "all": every pull request head and every push to the default branch. "newest_main": only
 * pushes to the default branch, and only the newest one still waiting. That is the setting for a machine that is
 * rented by the hour and starts on demand, where testing every pull request would spend its hours in a day.
 */
export type CiScope = "all" | "newest_main";
export const CI_SCOPES: readonly CiScope[] = ["all", "newest_main"];
export function ciScopeOf(value: unknown): CiScope { return value === "newest_main" ? "newest_main" : "all"; }
export function runnerTakes(scope: CiScope, event: string): boolean { return scope === "all" || event === "push"; }
/** Queue a job only when some switched-on runner would take it; otherwise it would wait six hours and be cancelled. */
export function someRunnerTakes(scopes: readonly CiScope[], event: string): boolean { return scopes.some((scope) => runnerTakes(scope, event)); }

/**
 * When every runner is "newest_main", a new push replaces older pushes to the same branch that are still waiting.
 * The newer commit contains the older ones, so its result answers for the branch. A job that already runs finishes.
 */
export function supersededMainJobs<T extends { event: string; ref: string; commitSha: string; status: string }>(target: Pick<CiTarget, "event" | "ref" | "commitSha">, scopes: readonly CiScope[], open: readonly T[]): T[] {
  if (target.event !== "push" || !scopes.length || scopes.some((scope) => scope === "all")) return [];
  return open.filter((job) => job.event === "push" && job.ref === target.ref && job.commitSha !== target.commitSha && job.status === "queued");
}

/**
 * Split a job's time into waiting for a runner and running. Both are null until the part has happened;
 * a job cancelled while queued has a wait and no run.
 */
export function waitAndRun(createdAt: Date | string, claimedAt: Date | string | null, finishedAt: Date | string | null, now: Date = new Date()): { waitMs: number | null; runMs: number | null } {
  const at = (v: Date | string | null) => { if (v === null) return null; const t = v instanceof Date ? v.getTime() : Date.parse(v); return Number.isFinite(t) ? t : null; };
  const created = at(createdAt), claimed = at(claimedAt), finished = at(finishedAt);
  if (created === null) return { waitMs: null, runMs: null };
  if (claimed === null) return { waitMs: Math.max(0, (finished ?? now.getTime()) - created), runMs: null };
  return { waitMs: Math.max(0, claimed - created), runMs: Math.max(0, (finished ?? now.getTime()) - claimed) };
}

/** "Waited 4m for a runner · ran 11m 20s": where a job's time went, in words. null while there is nothing to say. */
export function waitAndRunLabel(split: { waitMs: number | null; runMs: number | null }, status: string): string | null {
  if (split.waitMs === null) return null;
  if (split.runMs === null) return status === "queued" ? `Waiting ${formatDuration(split.waitMs)} for a runner` : `Waited ${formatDuration(split.waitMs)} for a runner`;
  return `Waited ${formatDuration(split.waitMs)} for a runner · ${status === "running" ? "running" : "ran"} ${formatDuration(split.runMs)}`;
}

/** A job's stored reason in plain words. */
export function ciReasonLabel(reason: string | null | undefined): string | null {
  if (!reason) return null;
  if (reason === CI_SUPERSEDED_REASON) return "stopped because a newer commit was pushed";
  if (reason === "no_runner_available") return "no runner picked it up within 6 hours";
  if (reason === "cancelled_by_person") return "cancelled by a person";
  if (reason === "runner_stopped_reporting") return "the runner stopped reporting";
  return reason.replaceAll("_", " ");
}

export interface RunnerSpeedSummary {
  /** Passing jobs measured. */
  jobs: number;
  /** Medians in milliseconds, from push to result, and its two parts. */
  toResultMs: number; waitMs: number; runMs: number;
  /** Set only from jobs that also have GitHub's time for the same commit (both medians over those same jobs). */
  paired: { jobs: number; v19Ms: number; githubMs: number; label: string; faster: boolean } | null;
}

/**
 * A repository's tests on V19 runners over a window, for the Pipeline speed card. Passing jobs only (a failed
 * or cancelled job's time says nothing about speed). null when no passing job was claimed and finished.
 */
export function summarizeRunnerSpeed(jobs: ReadonlyArray<{ status: string; createdAt: Date | string; claimedAt: Date | string | null; finishedAt: Date | string | null; durationMs: number | null; githubDurationMs: number | null }>): RunnerSpeedSummary | null {
  const median = (xs: number[]) => { const sorted = [...xs].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]!; };
  const measured = jobs.flatMap((job) => {
    if (job.status !== "succeeded" || !job.durationMs || job.durationMs <= 0 || !job.finishedAt) return [];
    const split = waitAndRun(job.createdAt, job.claimedAt, job.finishedAt);
    return split.waitMs === null || split.runMs === null ? [] : [{ totalMs: job.durationMs, waitMs: split.waitMs, runMs: split.runMs, githubMs: job.githubDurationMs }];
  });
  if (!measured.length) return null;
  const both = measured.filter((j) => j.githubMs && j.githubMs > 0);
  const v19Ms = both.length ? median(both.map((j) => j.totalMs)) : 0;
  const githubMs = both.length ? median(both.map((j) => j.githubMs!)) : 0;
  const compared = both.length ? speedComparison(v19Ms, githubMs) : null;
  return {
    jobs: measured.length,
    toResultMs: median(measured.map((j) => j.totalMs)), waitMs: median(measured.map((j) => j.waitMs)), runMs: median(measured.map((j) => j.runMs)),
    paired: compared ? { jobs: both.length, v19Ms, githubMs, label: compared.label, faster: compared.faster } : null,
  };
}

/** Keep the end of a growing log: failures are at the bottom. */
export function appendTail(current: string | null, chunk: string, max = CI_LOG_TAIL_CHARS): string {
  const next = (current ?? "") + chunk;
  return next.length > max ? next.slice(next.length - max) : next;
}

export interface CiStepReport { name: string; status: "succeeded" | "failed" | "skipped" | "running" | "timed_out"; durationMs: number | null }

/** Steps as a runner reports them, cut to the pipeline's own step names (a runner can't rename or add steps). */
export function cleanStepReports(input: unknown, pipeline: CiPipeline): CiStepReport[] | null {
  if (!Array.isArray(input) || input.length > pipeline.steps.length) return null;
  const out: CiStepReport[] = [];
  for (let i = 0; i < input.length; i++) {
    const item = input[i] as Record<string, unknown> | null;
    const status = item?.status;
    if (!item || !["succeeded", "failed", "skipped", "running", "timed_out"].includes(status as string)) return null;
    const durationMs = typeof item.durationMs === "number" && Number.isFinite(item.durationMs) && item.durationMs >= 0 ? Math.round(item.durationMs) : null;
    out.push({ name: pipeline.steps[i]!.name, status: status as CiStepReport["status"], durationMs });
  }
  return out;
}

/** Runner CPU and memory limits a workspace admin may set for test jobs. */
export function validRunnerLimits(cpus: unknown, memoryMb: unknown): { cpus: number; memoryMb: number } | null {
  if (typeof cpus !== "number" || !Number.isInteger(cpus) || cpus < 1 || cpus > 64) return null;
  if (typeof memoryMb !== "number" || !Number.isInteger(memoryMb) || memoryMb < 2048 || memoryMb > 262_144) return null;
  return { cpus, memoryMb };
}

/** A pull request list's short word for V19 Runner's tests on its head commit, with a colour tone. null when it wasn't tested. */
export function runnerTestsBadge(status: string | null | undefined): { label: string; tone: "neutral" | "blue" | "green" | "red" } | null {
  switch (status) {
    case "queued": return { label: "Tests waiting", tone: "neutral" };
    case "running": return { label: "Tests running", tone: "blue" };
    case "succeeded": return { label: "Tests passed", tone: "green" };
    case "failed": return { label: "Tests failed", tone: "red" };
    case "timed_out": return { label: "Tests timed out", tone: "red" };
    case "cancelled": return { label: "Tests cancelled", tone: "neutral" };
    default: return null;
  }
}

export type CiRerunRefusal = "job_not_finished" | "job_passed" | "job_superseded" | "pipeline_invalid" | "attempt_limit";

/** One commit is tested at most this many times. More reruns would hide a real failure behind luck. */
export const CI_MAX_ATTEMPTS = 5;
/** How much of an earlier attempt's log is kept: enough to read why it failed, not the whole run. */
export const CI_ATTEMPT_LOG_BYTES = 16 * 1024;

/** An earlier attempt of the same job on the same commit, kept when someone runs the tests again. */
export type CiAttempt = {
  attempt: number;
  status: CiJobStatus;
  reason: string | null;
  exitCode: number | null;
  durationMs: number | null;
  finishedAt: string | null;
  /** The first step that failed or timed out, by name. */
  failedStep: string | null;
  logTail: string | null;
  rerunBy: string;
};

/** The name of the first step that failed or timed out, from the runner's own step report. */
export function failedStepName(steps: unknown): string | null {
  if (!Array.isArray(steps)) return null;
  const step = steps.find((s) => (s as { status?: unknown })?.status === "failed" || (s as { status?: unknown })?.status === "timed_out") as { name?: unknown } | undefined;
  return typeof step?.name === "string" ? step.name.slice(0, 200) : null;
}

/** The kept end of a log: its last `CI_ATTEMPT_LOG_BYTES` bytes, cut on a line break when there is one. */
export function attemptLogTail(log: string | null): string | null {
  if (!log) return null;
  const bytes = new TextEncoder().encode(log);
  if (bytes.length <= CI_ATTEMPT_LOG_BYTES) return log;
  const cut = new TextDecoder().decode(bytes.slice(bytes.length - CI_ATTEMPT_LOG_BYTES)).replace(/^\uFFFD+/, "");
  const nl = cut.indexOf("\n");
  return nl >= 0 && nl < 512 ? cut.slice(nl + 1) : cut;
}

/** Reads the stored attempts back, dropping anything malformed. Oldest first. */
export function parseAttempts(value: unknown): CiAttempt[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((a) => {
    const x = a as Partial<CiAttempt> | null;
    if (!x || typeof x.attempt !== "number" || typeof x.status !== "string" || !CI_FINAL.includes(x.status as CiJobStatus)) return [];
    return [{ attempt: x.attempt, status: x.status as CiJobStatus, reason: x.reason ?? null, exitCode: x.exitCode ?? null, durationMs: x.durationMs ?? null,
      finishedAt: x.finishedAt ?? null, failedStep: x.failedStep ?? null, logTail: x.logTail ?? null, rerunBy: typeof x.rerunBy === "string" ? x.rerunBy : "" }];
  });
}

/** The record kept for the attempt that is being replaced by a rerun. */
export function attemptRecord(job: { attempt?: number | null; status: string; reason: string | null; exitCode: number | null; durationMs: number | null; finishedAt: Date | null; steps: unknown; logTail: string | null }, rerunBy: string): CiAttempt {
  return {
    attempt: job.attempt ?? 1, status: job.status as CiJobStatus, reason: job.reason, exitCode: job.exitCode, durationMs: job.durationMs,
    finishedAt: job.finishedAt ? job.finishedAt.toISOString() : null, failedStep: failedStepName(job.steps), logTail: attemptLogTail(job.logTail), rerunBy,
  };
}

/**
 * Whether the tests on this commit are flaky: the latest attempt passed, but an earlier attempt on the very same
 * commit failed or timed out. Nothing changed in the code between them, so the result depended on luck.
 * null when there is nothing to say.
 */
export function flakyVerdict(job: { status: string; attempt?: number | null; attempts?: unknown }): { label: string; failedStep: string | null } | null {
  if (job.status !== "succeeded") return null;
  const failures = parseAttempts(job.attempts).filter((a) => a.status === "failed" || a.status === "timed_out");
  if (!failures.length) return null;
  const first = failures[0]!;
  const step = failures.map((a) => a.failedStep).find(Boolean) ?? null;
  return {
    label: `Flaky: passed on attempt ${job.attempt ?? failures.length + 1} after ${failures.length === 1 ? `attempt ${first.attempt}` : `${failures.length} attempts`} failed on the same commit`,
    failedStep: step,
  };
}

/**
 * Whether a finished job may run again on the same commit: only a failed, timed-out or cancelled one, never one V19
 * stopped because a newer commit arrived (test that commit instead), and never one whose .v19/ci.json was invalid
 * (running it again can't help; fix the file in a new commit). null when it may.
 */
export function ciRerunRefusal(job: { status: string; reason: string | null; pipeline: unknown; attempt?: number | null }): CiRerunRefusal | null {
  if (job.status === "queued" || job.status === "running") return "job_not_finished";
  if (job.status === "succeeded") return "job_passed";
  if (job.reason === CI_SUPERSEDED_REASON) return "job_superseded";
  const steps = (job.pipeline as { steps?: unknown } | null)?.steps;
  if (!Array.isArray(steps) || steps.length === 0) return "pipeline_invalid";
  if ((job.attempt ?? 1) >= CI_MAX_ATTEMPTS) return "attempt_limit";
  return null;
}
