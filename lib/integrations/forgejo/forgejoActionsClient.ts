import "server-only";

import { z } from "zod";
import type { ForgejoCredential } from "./forgejoServer";
import { COMMIT_SHA, createForgejoApi, SEGMENT, type ForgejoApiOptions } from "./forgejoApi";

/**
 * The server's CI (Forgejo Actions / Gitea Actions, the same workflow
 * format as GitHub Actions) read through V19's token: runs, their jobs,
 * job logs, the workflows a repository has, and starting a workflow by hand.
 *
 * Runs and jobs use the GitHub-compatible endpoints (Gitea 1.25+, Forgejo
 * with the runs API). Older servers only list tasks; V19 then shows the
 * runs it can see and links to the server for logs.
 */

export const RUNS_PER_PAGE = 25;
/** Largest job log V19 shows; bigger ones open on the server. */
export const MAX_JOB_LOG_BYTES = 2 * 1024 * 1024;

export type RunStatus = "queued" | "waiting" | "in_progress" | "completed" | "unknown";
export type RunConclusion = "success" | "failure" | "cancelled" | "skipped" | "neutral" | "timed_out" | "action_required" | null;

export interface ActionRun {
  id: number;
  number: number;
  title: string;
  workflow: string;
  event: string;
  branch: string;
  headSha: string;
  status: RunStatus;
  conclusion: RunConclusion;
  actor: string | null;
  startedAt: string | null;
  completedAt: string | null;
  htmlUrl: string;
  attempt: number;
}

export interface ActionJob {
  id: number;
  runId: number;
  name: string;
  status: RunStatus;
  conclusion: RunConclusion;
  labels: string[];
  runner: string | null;
  startedAt: string | null;
  completedAt: string | null;
  htmlUrl: string;
}

export interface ActionArtifact { id: number; name: string; size: number; expired: boolean; expiresAt: string | null }

const artifactsSchema = z.object({
  artifacts: z.array(z.object({
    id: z.number().int().positive(),
    name: z.string().max(500),
    size_in_bytes: z.number().int().nonnegative().nullish(),
    expired: z.boolean().nullish(),
    expires_at: z.string().nullish(),
  }).passthrough()).max(500).nullish(),
}).passthrough();

export interface ActionWorkflow { id: string; name: string; path: string; state: string; htmlUrl: string }

const STATUSES = new Set(["queued", "waiting", "in_progress", "completed"]);
const CONCLUSIONS = new Set(["success", "failure", "cancelled", "skipped", "neutral", "timed_out", "action_required"]);

/** Normalizes status/conclusion pairs; older servers report "success"/"failure" as the status. */
export function normalizeRunState(status: string | null | undefined, conclusion: string | null | undefined): { status: RunStatus; conclusion: RunConclusion } {
  const s = (status ?? "").toLowerCase();
  const c = (conclusion ?? "").toLowerCase();
  if (CONCLUSIONS.has(s)) return { status: "completed", conclusion: s as RunConclusion };
  if (s === "running") return { status: "in_progress", conclusion: null };
  if (s === "blocked") return { status: "waiting", conclusion: null };
  if (STATUSES.has(s)) return { status: s as RunStatus, conclusion: s === "completed" && CONCLUSIONS.has(c) ? (c as RunConclusion) : null };
  return { status: "unknown", conclusion: null };
}

/** "v19-smoke.yml@refs/heads/main" → "v19-smoke.yml". */
export function workflowFile(path: string | null | undefined): string {
  return (path ?? "").split("@")[0].split("/").pop() ?? "";
}

const actor = z.object({ login: z.string().max(255) }).passthrough().nullish();
const runSchema = z.object({
  id: z.number().int().positive(),
  run_number: z.number().int().nonnegative().nullish(),
  run_attempt: z.number().int().nonnegative().nullish(),
  display_title: z.string().max(2000).nullish(),
  path: z.string().max(1000).nullish(),
  event: z.string().max(100).nullish(),
  head_branch: z.string().max(255).nullish(),
  head_sha: z.string().max(64).nullish(),
  status: z.string().max(40).nullish(),
  conclusion: z.string().max(40).nullish(),
  started_at: z.string().max(64).nullish(),
  completed_at: z.string().max(64).nullish(),
  html_url: z.string().max(2000).nullish(),
  actor,
  trigger_actor: actor,
}).passthrough();
const runsSchema = z.object({ workflow_runs: z.array(runSchema).max(200).nullish(), total_count: z.number().int().nonnegative().nullish() }).passthrough();
const jobSchema = z.object({
  id: z.number().int().positive(),
  run_id: z.number().int().positive(),
  name: z.string().max(500),
  labels: z.array(z.string().max(200)).max(50).nullish(),
  status: z.string().max(40).nullish(),
  conclusion: z.string().max(40).nullish(),
  runner_name: z.string().max(255).nullish(),
  started_at: z.string().max(64).nullish(),
  completed_at: z.string().max(64).nullish(),
  html_url: z.string().max(2000).nullish(),
}).passthrough();
const jobsSchema = z.object({ jobs: z.array(jobSchema).max(500).nullish(), total_count: z.number().int().nonnegative().nullish() }).passthrough();
const taskSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().max(500).nullish(),
  head_branch: z.string().max(255).nullish(),
  head_sha: z.string().max(64).nullish(),
  run_number: z.number().int().nonnegative(),
  event: z.string().max(100).nullish(),
  display_title: z.string().max(2000).nullish(),
  status: z.string().max(40).nullish(),
  workflow_id: z.string().max(500).nullish(),
  url: z.string().max(2000).nullish(),
  created_at: z.string().max(64).nullish(),
  updated_at: z.string().max(64).nullish(),
  run_started_at: z.string().max(64).nullish(),
}).passthrough();
const tasksSchema = z.object({ workflow_runs: z.array(taskSchema).max(500).nullish(), total_count: z.number().int().nonnegative().nullish() }).passthrough();
const workflowsSchema = z.object({ workflows: z.array(z.object({ id: z.string().max(500), name: z.string().max(500).nullish(), path: z.string().max(1000), state: z.string().max(40).nullish(), html_url: z.string().max(2000).nullish() }).passthrough()).max(200).nullish() }).passthrough();

const WORKFLOW_ID = /^[A-Za-z0-9_.-]{1,200}\.ya?ml$/;

/** True for a workflow file name the server accepts (`deploy.yml`). */
export function isWorkflowFile(name: string): boolean {
  return WORKFLOW_ID.test(name);
}
const ZERO_TIME = /^0001-01-01/;
const time = (value: string | null | undefined) => (value && !ZERO_TIME.test(value) ? value : null);

export interface RunFilter { branch?: string; event?: string; status?: string; workflow?: string }

export function createForgejoActionsClient(credential: ForgejoCredential, repository: { owner: string; name: string }, opts: ForgejoApiOptions = {}) {
  if (!SEGMENT.test(repository.owner) || !SEGMENT.test(repository.name)) throw new Error("forgejo_not_found");
  const api = createForgejoApi(credential, opts);
  const repoPath = `/api/v1/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`;
  const sameServer = (url: string | null | undefined): url is string => { if (!url) return false; try { return new URL(url).origin === api.origin; } catch { return false; } };

  function toRun(row: z.infer<typeof runSchema>): ActionRun {
    const state = normalizeRunState(row.status, row.conclusion);
    return {
      id: row.id,
      number: row.run_number ?? row.id,
      title: (row.display_title ?? "").split("\n")[0].slice(0, 300),
      workflow: workflowFile(row.path),
      event: row.event ?? "",
      branch: row.head_branch ?? "",
      headSha: row.head_sha && COMMIT_SHA.test(row.head_sha) ? row.head_sha : "",
      ...state,
      actor: row.trigger_actor?.login ?? row.actor?.login ?? null,
      startedAt: time(row.started_at),
      completedAt: time(row.completed_at),
      htmlUrl: sameServer(row.html_url) ? row.html_url : "",
      attempt: row.run_attempt ?? 0,
    };
  }

  function toJob(row: z.infer<typeof jobSchema>): ActionJob {
    return {
      id: row.id,
      runId: row.run_id,
      name: row.name,
      ...normalizeRunState(row.status, row.conclusion),
      labels: row.labels ?? [],
      runner: row.runner_name || null,
      startedAt: time(row.started_at),
      completedAt: time(row.completed_at),
      htmlUrl: sameServer(row.html_url) ? row.html_url : "",
    };
  }

  return {
    /**
     * One page of runs, newest first. `source: "tasks"` means the server has no
     * runs API: runs are rebuilt from its task list, without ids for logs.
     */
    async listRuns(page = 1, filter: RunFilter = {}): Promise<{ runs: ActionRun[]; total: number; source: "runs" | "tasks" }> {
      const query: Record<string, string> = { page: String(Math.max(1, Math.min(200, page))), limit: String(RUNS_PER_PAGE) };
      if (filter.branch) query.branch = filter.branch.slice(0, 255);
      if (filter.event) query.event = filter.event.slice(0, 50);
      if (filter.status) query.status = filter.status.slice(0, 30);
      const rows = await api.getJson(`${repoPath}/actions/runs`, query, runsSchema, { allowMissing: true, limit: 4 * 1024 * 1024 });
      if (rows) {
        let runs = (rows.workflow_runs ?? []).map(toRun);
        if (filter.workflow) runs = runs.filter((run) => run.workflow === filter.workflow);
        return { runs, total: rows.total_count ?? runs.length, source: "runs" };
      }
      const tasks = await api.getJson(`${repoPath}/actions/tasks`, { page: query.page, limit: "50" }, tasksSchema, { allowMissing: true, limit: 4 * 1024 * 1024 });
      const byRun = new Map<string, ActionRun>();
      for (const task of tasks?.workflow_runs ?? []) {
        const key = `${task.workflow_id ?? ""}#${task.run_number}`;
        const state = normalizeRunState(task.status, null);
        const existing = byRun.get(key);
        if (existing) {
          // A run failed if any job failed; it's running while any job runs.
          if (state.status !== "completed") { existing.status = state.status; existing.conclusion = null; }
          else if (existing.status === "completed" && state.conclusion === "failure") existing.conclusion = "failure";
          continue;
        }
        byRun.set(key, {
          id: task.run_number, number: task.run_number, title: (task.display_title ?? "").split("\n")[0].slice(0, 300), workflow: task.workflow_id ?? "",
          event: task.event ?? "", branch: task.head_branch ?? "", headSha: task.head_sha && COMMIT_SHA.test(task.head_sha) ? task.head_sha : "",
          ...state, actor: null, startedAt: time(task.run_started_at ?? task.created_at), completedAt: state.status === "completed" ? time(task.updated_at) : null,
          htmlUrl: sameServer(task.url) ? task.url : "", attempt: 0,
        });
      }
      let runs = [...byRun.values()].sort((a, b) => b.number - a.number);
      if (filter.workflow) runs = runs.filter((run) => run.workflow === filter.workflow);
      if (filter.branch) runs = runs.filter((run) => run.branch === filter.branch);
      return { runs, total: runs.length, source: "tasks" };
    },

    async getRun(id: number): Promise<ActionRun | null> {
      if (!Number.isInteger(id) || id < 1) return null;
      const row = await api.getJson(`${repoPath}/actions/runs/${id}`, {}, runSchema, { allowMissing: true });
      return row ? toRun(row) : null;
    },

    async listRunJobs(id: number): Promise<ActionJob[] | null> {
      if (!Number.isInteger(id) || id < 1) return null;
      const rows = await api.getJson(`${repoPath}/actions/runs/${id}/jobs`, { limit: "100", page: "1" }, jobsSchema, { allowMissing: true, limit: 2 * 1024 * 1024 });
      return rows ? (rows.jobs ?? []).map(toJob).sort((a, b) => a.id - b.id) : null;
    },

    /** Files the run uploaded (build outputs, reports); [] when none or the server can't list them. */
    async listRunArtifacts(id: number): Promise<ActionArtifact[]> {
      if (!Number.isInteger(id) || id < 1) return [];
      const rows = await api.getJson(`${repoPath}/actions/runs/${id}/artifacts`, {}, artifactsSchema, { allowMissing: true });
      return (rows?.artifacts ?? []).map((row) => ({ id: row.id, name: row.name, size: row.size_in_bytes ?? 0, expired: row.expired ?? false, expiresAt: time(row.expires_at) }));
    },

    /** The job's plain-text log; "too_large" past MAX_JOB_LOG_BYTES; null when it has none yet. */
    async readJobLog(jobId: number): Promise<string | "too_large" | null> {
      if (!Number.isInteger(jobId) || jobId < 1) return null;
      try {
        const text = await api.getText(`${repoPath}/actions/jobs/${jobId}/logs`, {}, MAX_JOB_LOG_BYTES);
        return text === null ? "too_large" : text;
      } catch (error) {
        if (error instanceof Error && error.message === "forgejo_not_found") return null;
        throw error;
      }
    },

    async listWorkflows(): Promise<ActionWorkflow[]> {
      const rows = await api.getJson(`${repoPath}/actions/workflows`, {}, workflowsSchema, { allowMissing: true });
      return (rows?.workflows ?? [])
        .filter((row) => WORKFLOW_ID.test(row.id))
        .map((row) => ({ id: row.id, name: row.name || row.id, path: row.path, state: row.state ?? "active", htmlUrl: row.html_url && sameServer(row.html_url) ? row.html_url : "" }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    /** Starts a workflow that has `on: workflow_dispatch` on a branch, with optional inputs. */
    async dispatchWorkflow(workflowId: string, ref: string, inputs: Record<string, string> = {}): Promise<void> {
      if (!WORKFLOW_ID.test(workflowId)) throw new Error("forgejo_not_found");
      await api.write("POST", `${repoPath}/actions/workflows/${encodeURIComponent(workflowId)}/dispatches`, { ref, inputs });
    },
  };
}

export type ForgejoActionsClient = ReturnType<typeof createForgejoActionsClient>;
