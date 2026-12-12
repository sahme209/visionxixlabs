import { call, isRecord, isoTime, str, type SchedulerTransport } from "../schedulerHttp";
import { guarded, stoppableRun, JOB_LIMIT, RUN_LIMIT, withLatestRuns, type NormalizedRunState, type SchedulerAdapter, type SchedulerJob, type SchedulerRun, type WriteGuard } from "../schedulerTypes";

/**
 * Databricks Jobs (Jobs API 2.2, AWS, Azure or GCP workspace). Run now is
 * `jobs/run-now` with no parameter overrides; pause/resume flip `pause_status`
 * on the job's existing schedule, file-arrival trigger or continuous setting,
 * re-sending the rest of that block unchanged (Databricks does not merge
 * nested fields). Stop is `jobs/runs/cancel` on one active run of the job.
 * Never reads notebook output, logs or parameters.
 */
const ID = /^[1-9][0-9]{0,18}$/;
const LIFE: Record<string, NormalizedRunState> = { QUEUED: "queued", PENDING: "queued", BLOCKED: "queued", WAITING_FOR_RETRY: "queued", RUNNING: "running", TERMINATING: "running" };
const RESULT: Record<string, NormalizedRunState> = { SUCCESS: "succeeded", SUCCESS_WITH_FAILURES: "failed", FAILED: "failed", TIMEDOUT: "failed", UPSTREAM_FAILED: "failed", MAXIMUM_CONCURRENT_RUNS_REACHED: "failed", CANCELED: "cancelled", UPSTREAM_CANCELED: "cancelled", EXCLUDED: "cancelled" };
const PAUSABLE = ["schedule", "trigger", "continuous"] as const;

function toRun(r: Record<string, unknown>): SchedulerRun {
  const s = isRecord(r.state) ? r.state : {};
  const life = typeof s.life_cycle_state === "string" ? s.life_cycle_state : "UNKNOWN";
  const result = typeof s.result_state === "string" ? s.result_state : null;
  const normalized = result ? RESULT[result] ?? "unknown" : LIFE[life] ?? (life === "INTERNAL_ERROR" ? "failed" : life === "SKIPPED" ? "cancelled" : "unknown");
  return { id: String(r.run_id), state: result ?? life, normalized, startedAt: isoTime(r.start_time), endedAt: typeof r.end_time === "number" && r.end_time > 0 ? isoTime(r.end_time) : null };
}

export class DatabricksScheduler implements SchedulerAdapter {
  constructor(private readonly baseUrl: string, private readonly token: string, private readonly http: SchedulerTransport, private readonly guard?: WriteGuard) {}
  private req(method: "GET" | "POST", path: string, body?: unknown) {
    return call(this.http, "databricks", { method, url: `${this.baseUrl}/api/2.2/jobs/${path}`, headers: { authorization: `Bearer ${this.token}` }, ...(body === undefined ? {} : { body }) });
  }
  private id(jobId: string) { if (!ID.test(jobId)) throw new Error("databricks_selection_invalid"); return Number(jobId); }
  private static pausable(settings: Record<string, unknown>) {
    const key = PAUSABLE.find((k) => isRecord(settings[k]));
    return key ? { key, block: settings[key] as Record<string, unknown> } : null;
  }

  async listJobs(): Promise<SchedulerJob[]> {
    const body = await this.req("GET", `list?limit=${JOB_LIMIT}`);
    if (!isRecord(body)) throw new Error("databricks_response_invalid");
    const jobs = Array.isArray(body.jobs) ? body.jobs.filter(isRecord) : [];
    const listed: SchedulerJob[] = jobs.flatMap((j) => {
      const id = typeof j.job_id === "number" && Number.isSafeInteger(j.job_id) ? String(j.job_id) : null;
      const settings = isRecord(j.settings) ? j.settings : {};
      if (!id) return [];
      const p = DatabricksScheduler.pausable(settings);
      const detail = p?.key === "schedule" && typeof p.block.quartz_cron_expression === "string" ? `Schedule ${p.block.quartz_cron_expression.slice(0, 80)}` : p?.key === "trigger" ? "Trigger" : p?.key === "continuous" ? "Continuous" : "Manual only";
      return [{ id, name: str(settings.name) ?? `Job ${id}`, paused: p ? p.block.pause_status === "PAUSED" : null, canTrigger: true, canPause: Boolean(p), detail }];
    });
    const ids = new Set(listed.map((j) => j.id));
    // One page of the workspace's newest runs (Databricks caps a page at 25). A job
    // with no run in it shows "no recent run", never a guessed state.
    return withLatestRuns(listed, async () => {
      const recent = await this.req("GET", `runs/list?limit=${RUN_LIMIT}`);
      if (!isRecord(recent)) throw new Error("databricks_response_invalid");
      return (Array.isArray(recent.runs) ? recent.runs.filter(isRecord) : []).flatMap((r) => typeof r.run_id === "number" && typeof r.job_id === "number" && ids.has(String(r.job_id)) ? [{ jobId: String(r.job_id), run: toRun(r) }] : []);
    });
  }

  async listRuns(jobId: string): Promise<SchedulerRun[]> {
    const id = this.id(jobId);
    const body = await this.req("GET", `runs/list?job_id=${id}&limit=${RUN_LIMIT}`);
    if (!isRecord(body)) throw new Error("databricks_response_invalid");
    const runs = Array.isArray(body.runs) ? body.runs.filter(isRecord) : [];
    return runs.flatMap((r) => {
      return typeof r.run_id === "number" && r.job_id === id ? [toRun(r)] : [];
    });
  }

  async trigger(jobId: string) {
    const id = this.id(jobId);
    await guarded(this.guard, "databricks");
    const body = await this.req("POST", "run-now", { job_id: id });
    if (!isRecord(body) || typeof body.run_id !== "number") throw new Error("databricks_trigger_outcome_unknown");
    return { runId: String(body.run_id) };
  }

  async setPaused(jobId: string, paused: boolean) {
    const id = this.id(jobId);
    const job = await this.req("GET", `get?job_id=${id}`);
    const settings = isRecord(job) && isRecord(job.settings) ? job.settings : null;
    const p = settings ? DatabricksScheduler.pausable(settings) : null;
    if (!p) throw new Error("databricks_pause_unsupported");
    await guarded(this.guard, "databricks");
    await this.req("POST", "update", { job_id: id, new_settings: { [p.key]: { ...p.block, pause_status: paused ? "PAUSED" : "UNPAUSED" } } });
    const after = await this.req("GET", `get?job_id=${id}`);
    const block = isRecord(after) && isRecord(after.settings) && isRecord(after.settings[p.key]) ? after.settings[p.key] as Record<string, unknown> : {};
    if ((block.pause_status === "PAUSED") !== paused) throw new Error("databricks_pause_outcome_unknown");
    return { paused };
  }

  async cancel(jobId: string, runId: string) {
    this.id(jobId);
    if (!ID.test(runId)) throw new Error("databricks_selection_invalid");
    await stoppableRun(this, jobId, runId, "databricks");
    await guarded(this.guard, "databricks");
    // Databricks answers {} and cancels asynchronously; the run shows TERMINATING, then CANCELED.
    const body = await this.req("POST", "runs/cancel", { run_id: Number(runId) });
    if (!isRecord(body)) throw new Error("databricks_cancel_outcome_unknown");
    return { runId, stopping: true as const };
  }
}
