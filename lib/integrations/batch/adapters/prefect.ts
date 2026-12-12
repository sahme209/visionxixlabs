import { call, isRecord, isoTime, str, type SchedulerTransport } from "../schedulerHttp";
import { guarded, stoppableRun, JOB_LIMIT, RECENT_RUN_LIMIT, RUN_LIMIT, withLatestRuns, type NormalizedRunState, type SchedulerAdapter, type SchedulerJob, type SchedulerRun, type WriteGuard } from "../schedulerTypes";

/**
 * Prefect: a job is a deployment (the thing Prefect can run on demand and
 * pause). Run now = create a flow run from the deployment; pause/resume use
 * Prefect's own deployment pause endpoints; stop moves a flow run to
 * Cancelling, which Prefect's worker then ends. Never reads logs, parameters or results.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATES: Record<string, NormalizedRunState> = { SCHEDULED: "queued", PENDING: "queued", RUNNING: "running", PAUSED: "running", CANCELLING: "running", COMPLETED: "succeeded", FAILED: "failed", CRASHED: "failed", CANCELLED: "cancelled" };
/** Runs that have actually happened or are happening; future scheduled runs are not a "latest run". */
const SEEN_STATES = ["PENDING", "RUNNING", "PAUSED", "CANCELLING", "COMPLETED", "FAILED", "CRASHED", "CANCELLED"];

function toRun(r: Record<string, unknown>): SchedulerRun | null {
  const runId = typeof r.id === "string" && UUID.test(r.id) ? r.id : null;
  if (!runId) return null;
  const state = typeof r.state_type === "string" ? r.state_type : "UNKNOWN";
  return { id: runId, state: str(r.state_name, 80) ?? state, normalized: STATES[state] ?? "unknown", startedAt: isoTime(r.start_time), endedAt: isoTime(r.end_time) };
}

export class PrefectScheduler implements SchedulerAdapter {
  constructor(private readonly apiUrl: string, private readonly token: string, private readonly http: SchedulerTransport, private readonly guard?: WriteGuard) {}

  private req(method: "GET" | "POST", path: string, body?: unknown) {
    return call(this.http, "prefect", { method, url: `${this.apiUrl}${path}`, headers: { authorization: `Bearer ${this.token}` }, ...(body === undefined ? {} : { body }) });
  }
  private id(jobId: string) { if (!UUID.test(jobId)) throw new Error("prefect_selection_invalid"); return jobId; }

  async listJobs(): Promise<SchedulerJob[]> {
    const body = await this.req("POST", "/deployments/filter", { limit: JOB_LIMIT, offset: 0, sort: "NAME_ASC" });
    if (!Array.isArray(body)) throw new Error("prefect_deployment_response_invalid");
    const jobs: SchedulerJob[] = body.filter(isRecord).flatMap((d) => {
      const id = typeof d.id === "string" && UUID.test(d.id) ? d.id : null; const name = str(d.name);
      if (!id || !name) return [];
      const schedules = Array.isArray(d.schedules) ? d.schedules.length : 0;
      return [{ id, name, paused: typeof d.paused === "boolean" ? d.paused : null, canTrigger: true, canPause: typeof d.paused === "boolean", detail: schedules ? `${schedules} schedule${schedules === 1 ? "" : "s"}` : "No schedule" }];
    });
    const ids = new Set(jobs.map((j) => j.id));
    return withLatestRuns(jobs, async () => {
      const runs = await this.req("POST", "/flow_runs/filter", { deployments: { id: { any_: [...ids] } }, flow_runs: { state: { type: { any_: SEEN_STATES } } }, limit: RECENT_RUN_LIMIT, offset: 0, sort: "EXPECTED_START_TIME_DESC" });
      if (!Array.isArray(runs)) throw new Error("prefect_run_response_invalid");
      return runs.filter(isRecord).flatMap((r) => {
        const run = toRun(r);
        return run && typeof r.deployment_id === "string" && ids.has(r.deployment_id) ? [{ jobId: r.deployment_id, run }] : [];
      });
    });
  }

  async listRuns(jobId: string): Promise<SchedulerRun[]> {
    const id = this.id(jobId);
    const body = await this.req("POST", "/flow_runs/filter", { deployments: { id: { any_: [id] } }, limit: RUN_LIMIT, offset: 0, sort: "EXPECTED_START_TIME_DESC" });
    if (!Array.isArray(body)) throw new Error("prefect_run_response_invalid");
    return body.filter(isRecord).flatMap((r) => {
      // A row for another deployment means the filter was not honoured: drop it.
      const run = r.deployment_id === id ? toRun(r) : null;
      return run ? [run] : [];
    });
  }

  async trigger(jobId: string) {
    const id = this.id(jobId);
    await guarded(this.guard, "prefect");
    const body = await this.req("POST", `/deployments/${id}/create_flow_run`, { tags: ["v19"] });
    if (!isRecord(body) || typeof body.id !== "string" || !UUID.test(body.id) || body.deployment_id !== id) throw new Error("prefect_trigger_outcome_unknown");
    return { runId: body.id };
  }

  async setPaused(jobId: string, paused: boolean) {
    const id = this.id(jobId);
    await guarded(this.guard, "prefect");
    await this.req("POST", `/deployments/${id}/${paused ? "pause_deployment" : "resume_deployment"}`);
    const after = await this.req("GET", `/deployments/${id}`);
    if (!isRecord(after) || after.paused !== paused) throw new Error("prefect_pause_outcome_unknown");
    return { paused };
  }

  async cancel(jobId: string, runId: string) {
    this.id(jobId);
    if (!UUID.test(runId)) throw new Error("prefect_selection_invalid");
    await stoppableRun(this, jobId, runId, "prefect");
    await guarded(this.guard, "prefect");
    const body = await this.req("POST", `/flow_runs/${runId}/set_state`, { state: { type: "CANCELLING", name: "Cancelling", message: "Stopped from V19" }, force: false });
    if (!isRecord(body)) throw new Error("prefect_cancel_outcome_unknown");
    if (body.status === "REJECT" || body.status === "ABORT") throw new Error("prefect_cancel_refused");
    if (body.status !== "ACCEPT") throw new Error("prefect_cancel_outcome_unknown");
    return { runId, stopping: true as const };
  }
}
