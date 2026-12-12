/**
 * Governed deploys run by the V19 Runner, the pure side.
 *
 * A repository describes how it deploys in `.v19/deploy.json` (the same shape as `.v19/ci.json`: image, apt
 * packages, plain env, steps, V19 Secrets by name). When an environment names a V19 Runner server as the deploy
 * target for that repository, a governed deploy, after every gate passed, hands that exact file at the exact
 * approved commit to the server's runner. The runner runs the steps in its locked-down container and reports
 * back; the deployment execution, evidence pack, Watch, guard and lanes see it like any other deploy.
 *
 * No runtime imports beyond the CI kernel: everything here is a decision.
 */
import { CI_MAX_TIMEOUT_MINUTES, parsePipeline, type CiPipeline } from "@/lib/ci/ciKernel";
import { expandWindowsProcess, linuxProcessHasKinds } from "./windowsSteps";

export const DEPLOY_PROCESS_PATH = ".v19/deploy.json";
export const RUNNER_DEPLOY_ID_PREFIX = "dpl_";
/** A deploy no runner picks up in this time is cancelled: a person is waiting for it. */
export const RUNNER_DEPLOY_QUEUE_EXPIRY_MS = 30 * 60_000;
/** After a deploy's own time limit, the server closes it even if the runner keeps reporting. */
export const RUNNER_DEPLOY_LIMIT_GRACE_MS = 5 * 60_000;
/** Most V19 variables handed to one deploy as environment variables. */
export const RUNNER_DEPLOY_MAX_VARIABLES = 200;

export type RunnerDeployStatus = "held" | "queued" | "running" | "succeeded" | "failed" | "cancelled" | "timed_out";
export const RUNNER_DEPLOY_FINAL: readonly RunnerDeployStatus[] = ["succeeded", "failed", "cancelled", "timed_out"];

export const isRunnerDeployJobId = (value: unknown): value is string => typeof value === "string" && /^dpl_[A-Za-z0-9]{8,40}$/.test(value);
export const runnerDeployJobId = (rowId: string): string => `${RUNNER_DEPLOY_ID_PREFIX}${rowId}`;
export const runnerDeployRowId = (jobId: string): string => jobId.slice(RUNNER_DEPLOY_ID_PREFIX.length);

const ENV_KEY_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
/** Names the runner itself sets, or that V19 sets for every deploy. A variable can never replace them. */
const RESERVED = new Set(["HOME", "PATH", "USER", "V19_JOB", "CI", "SHLVL", "PACKAGES", "STEP_COUNT", "V19_ENVIRONMENT", "V19_COMMIT", "V19_EXECUTION", "V19_REPOSITORY", "V19_DEPLOY", "V19_SERVER", "V19_SERVERS", "V19_BATCH"]);

export type DeployProcessError = "deploy_process_missing" | "deploy_process_unreadable" | "deploy_process_too_large" | `deploy_process_invalid:${string}`;

/** Parse `.v19/deploy.json` text. `null` text means the file is not there at that commit. */
export function parseDeployProcess(text: string | null): { ok: true; pipeline: CiPipeline } | { ok: false; error: DeployProcessError } {
  if (text === null) return { ok: false, error: "deploy_process_missing" };
  if (text.length > 64 * 1024) return { ok: false, error: "deploy_process_too_large" };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: "deploy_process_invalid:pipeline_not_json" }; }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const input = raw as Record<string, unknown>;
    if (input.os === "windows") {
      // Windows: typed steps (IIS, services, checks) become PowerShell calls checked here, before anything runs.
      const expanded = expandWindowsProcess(input);
      if (!expanded.ok) return { ok: false, error: `deploy_process_invalid:${expanded.error}` };
      raw = expanded.raw;
    } else if (linuxProcessHasKinds(input)) {
      return { ok: false, error: "deploy_process_invalid:step_kind_needs_windows" };
    }
  }
  const parsed = parsePipeline(JSON.stringify(raw));
  return parsed.ok ? parsed : { ok: false, error: `deploy_process_invalid:${parsed.error}` };
}

/** The sentence a person reads when a deploy is refused because of its process file. */
export function deployProcessMessage(error: DeployProcessError): string {
  if (error === "deploy_process_missing") return `This commit has no ${DEPLOY_PROCESS_PATH}. Add one that lists the deploy steps, then deploy again.`;
  if (error === "deploy_process_unreadable") return `V19 could not read ${DEPLOY_PROCESS_PATH} at this commit from GitHub. Nothing was deployed; try again.`;
  if (error === "deploy_process_too_large") return `${DEPLOY_PROCESS_PATH} is larger than 64 KB.`;
  const why = error.slice("deploy_process_invalid:".length);
  if (why === "step_kind_needs_windows") return `${DEPLOY_PROCESS_PATH} has typed steps ("kind"), which run on a Windows runner only. Add "os": "windows", or write the step as "run".`;
  return `${DEPLOY_PROCESS_PATH} at this commit is not valid (${why.replace(/^pipeline_/, "").replace(/_/g, " ")}).`;
}

export interface DeployContext { environmentSlug: string; commitSha: string; executionId: string; repositoryFullName: string; rollbackOf?: string | null }

/**
 * The pipeline the runner receives: the process file at the commit, with the environment's resolved V19 variables
 * added as environment variables (a variable wins over the file's own env, because the environment is what was
 * approved), and V19's own facts last so nothing can pretend to be another environment or commit.
 * Variables whose names are not valid environment names are left out and listed, never renamed.
 */
export function deployPipeline(process: CiPipeline, variables: ReadonlyArray<readonly [string, string]>, ctx: DeployContext): { pipeline: CiPipeline; skipped: string[] } {
  const env: Record<string, string> = { ...process.env };
  const skipped: string[] = [];
  let taken = 0;
  for (const [key, value] of variables) {
    if (!ENV_KEY_RE.test(key) || RESERVED.has(key) || key.startsWith("STEP_") || value.includes("\u0000") || taken >= RUNNER_DEPLOY_MAX_VARIABLES) { skipped.push(key); continue; }
    env[key] = value;
    taken++;
  }
  env.V19_DEPLOY = ctx.rollbackOf ? "rollback" : "deploy";
  env.V19_ENVIRONMENT = ctx.environmentSlug;
  env.V19_COMMIT = ctx.commitSha;
  env.V19_EXECUTION = ctx.executionId;
  env.V19_REPOSITORY = ctx.repositoryFullName;
  return { pipeline: { ...process, timeoutMinutes: Math.min(process.timeoutMinutes, CI_MAX_TIMEOUT_MINUTES), env }, skipped };
}

/**
 * A pipeline V19 itself built and stored on a job (never a person's file). The deploy file's own env stays within
 * `.v19/ci.json`'s limits, but the environment's variables (up to RUNNER_DEPLOY_MAX_VARIABLES, values of any
 * length) and V19's facts are added after, so re-reading it with the file's 30-entry, 500-character env rule
 * would refuse every deploy with many variables. Everything else is checked exactly as the file was.
 */
export function readStoredPipeline(value: unknown): { ok: true; pipeline: CiPipeline } | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "pipeline_not_json" };
  const { env: rawEnv, ...rest } = value as Record<string, unknown>;
  const parsed = parsePipeline(JSON.stringify(rest));
  if (!parsed.ok) return parsed;
  const env: Record<string, string> = {};
  if (rawEnv !== undefined) {
    if (!rawEnv || typeof rawEnv !== "object" || Array.isArray(rawEnv)) return { ok: false, error: "pipeline_invalid_env" };
    const entries = Object.entries(rawEnv as Record<string, unknown>);
    if (entries.length > RUNNER_DEPLOY_MAX_VARIABLES + 60) return { ok: false, error: "pipeline_invalid_env" };
    for (const [key, val] of entries) {
      if (!ENV_KEY_RE.test(key) || key.startsWith("STEP_") || typeof val !== "string" || val.includes("\u0000")) return { ok: false, error: "pipeline_invalid_env" };
      env[key] = val;
    }
  }
  return { ok: true, pipeline: { ...parsed.pipeline, env } };
}

/** One server's copy of the rollout's pipeline: which server it is and which batch, so steps can say so. */
export function serverPipeline(pipeline: CiPipeline, server: { name: string }, batch: number, batches: number, servers: number): CiPipeline {
  return { ...pipeline, env: { ...pipeline.env, V19_SERVER: server.name.slice(0, 200), V19_SERVERS: String(servers), V19_BATCH: `${batch + 1}/${batches}` } };
}

/** Why a runner deploy is refused before anything runs: the servers that can't take it, by name. */
export function runnerServersNotReadyMessage(notReady: readonly string[]): string {
  const names = notReady.length <= 3 ? notReady.join(", ") : `${notReady.slice(0, 3).join(", ")} and ${notReady.length - 3} more`;
  return notReady.length <= 1
    ? `The V19 Runner server ${names || ""} for this environment is not connected or has jobs switched off (cockpit → Runners).`.replace("server  for", "server for")
    : `${notReady.length} of the V19 Runner servers for this environment (${names}) are not connected or have jobs switched off (cockpit → Runners). A rollout would stop at the first of them, so it does not start.`;
}

/** What the deployment execution becomes when the runner's deploy ends. */
export function runnerDeployExecutionOutcome(status: RunnerDeployStatus): { status: "queued" | "in_progress" | "completed"; conclusion: "success" | "failure" | "cancelled" | null } {
  if (status === "queued" || status === "held") return { status: "queued", conclusion: null };
  if (status === "running") return { status: "in_progress", conclusion: null };
  if (status === "succeeded") return { status: "completed", conclusion: "success" };
  if (status === "cancelled") return { status: "completed", conclusion: "cancelled" };
  return { status: "completed", conclusion: "failure" };
}

/** One plain sentence for the audit log and the release record. */
export function runnerDeploySummary(status: RunnerDeployStatus, reason: string | null, failedStep: string | null): string {
  if (status === "succeeded") return "The V19 Runner ran every deploy step and each one passed.";
  if (status === "cancelled") return reason === "no_runner_available" ? "No V19 Runner took this deploy within 30 minutes, so it was cancelled. Nothing ran." : "The deploy was cancelled before it finished.";
  if (status === "timed_out") return reason === "runner_stopped_reporting" ? "The V19 Runner stopped reporting during the deploy. What it changed before stopping is not known." : "The deploy ran past its time limit and was stopped.";
  return `The deploy failed${failedStep ? ` at step "${failedStep}"` : ""}${reason ? ` (${reason})` : ""}. Steps after it did not run.`;
}

/** The first step that did not pass, from the runner's step reports (same order as the pipeline). */
export function firstFailedStep(pipeline: CiPipeline, steps: unknown): string | null {
  if (!Array.isArray(steps)) return null;
  for (let i = 0; i < steps.length && i < pipeline.steps.length; i++) {
    const s = steps[i] as { status?: unknown } | null;
    if (s && (s.status === "failed" || s.status === "timed_out")) return pipeline.steps[i].name;
  }
  return null;
}

export function pastRunnerDeployLimit(claimedAt: Date | null, limitMinutes: number, now: Date): boolean {
  return claimedAt !== null && now.getTime() > claimedAt.getTime() + limitMinutes * 60_000 + RUNNER_DEPLOY_LIMIT_GRACE_MS;
}

const SET_OUTPUT_RE = /^##v19\[set-output name=([A-Za-z_][A-Za-z0-9_.-]{0,63})\](.*)$/;

/**
 * Output variables a deploy step prints, one per line: `##v19[set-output name=NAME]value`. Read from the log the
 * runner reports, so the runner needs no update. `previousTail` is the log already stored: a line split across two
 * reports is read once it is complete. Values are what the runner sent, so a secret value arrives masked.
 * The last line is left for the next report unless the deploy is done.
 */
export function outputsFromLog(previousTail: string | null, chunk: string, done: boolean): Array<[string, string]> {
  const before = (previousTail ?? "").slice(-8192);
  const startOfLast = before.lastIndexOf("\n") + 1;
  const text = before.slice(startOfLast) + chunk;
  const lines = text.split("\n");
  if (!done) lines.pop();
  const out: Array<[string, string]> = [];
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "").replace(/\u001b\[[0-9;]*m/g, "");
    const match = SET_OUTPUT_RE.exec(line);
    if (match) out.push([match[1], match[2].slice(0, 4096)]);
  }
  return out;
}

/** A short phrase for why a deploy stopped, for lists. */
export function runnerDeployReasonLabel(reason: string | null | undefined): string | null {
  if (!reason) return null;
  if (reason === "no_runner_available") return "no runner picked it up within 30 minutes, nothing ran";
  if (reason === "cancelled_by_person") return "stopped by a person";
  if (reason === "runner_stopped_reporting") return "the runner stopped reporting, outcome not known";
  if (reason === "ran_past_its_time_limit") return "ran past its time limit";
  if (reason === "rollout_stopped") return "the rollout stopped before this server's turn, nothing ran on it";
  return reason.replaceAll("_", " ");
}
