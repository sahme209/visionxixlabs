import { call, isRecord, isoTime, str, type SchedulerTransport } from "../schedulerHttp";
import { guarded, JOB_LIMIT, RUN_LIMIT, type NormalizedRunState, type SchedulerAdapter, type SchedulerJob, type SchedulerRun, type WriteGuard } from "../schedulerTypes";

/**
 * Prefect: a job is a deployment (the thing Prefect can run on demand and
 * pause). Run now = create a flow run from the deployment; pause/resume use
 * Prefect's own deployment pause endpoints. Never reads logs, parameters or results.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATES: Record<string, NormalizedRunState> = { SCHEDULED: "queued", PENDING: "queued", RUNNING: "running", PAUSED: "running", CANCELLING: "running", COMPLETED: "succeeded", FAILED: "failed", CRASHED: "failed", CANCELLED: "cancelled" };

export class PrefectScheduler implements SchedulerAdapter {
  constructor(private readonly apiUrl: string, private readonly token: string, private readonly http: SchedulerTransport, private readonly guard?: WriteGuard) {}

  private req(method: "GET" | "POST", path: string, body?: unknown) {
    return call(this.http, "prefect", { method, url: `${this.apiUrl}${path}`, headers: { authorization: `Bearer ${this.token}` }, ...(body === undefined ? {} : { body }) });
  }
  private id(jobId: string) { if (!UUID.test(jobId)) throw new Error("prefect_selection_invalid"); return jobId; }

  async listJobs(): Promise<SchedulerJob[]> {
    const body = await this.req("POST", "/deployments/filter", { limit: JOB_LIMIT, offset: 0, sort: "NAME_ASC" });
    if (!Array.isArray(body)) throw new Error("prefect_deployment_response_invalid");
    return body.filter(isRecord).flatMap((d) => {
      const id = typeof d.id === "string" && UUID.test(d.id) ? d.id : null; const name = str(d.name);
      if (!id || !name) return [];
      const schedules = Array.isArray(d.schedules) ? d.schedules.length : 0;
      return [{ id, name, paused: typeof d.paused === "boolean" ? d.paused : null, canTrigger: true, canPause: typeof d.paused === "boolean", detail: schedules ? `${schedules} schedule${schedules === 1 ? "" : "s"}` : "No schedule" }];
    });
  }

  async listRuns(jobId: string): Promise<SchedulerRun[]> {
    const id = this.id(jobId);
    const body = await this.req("POST", "/flow_runs/filter", { deployments: { id: { any_: [id] } }, limit: RUN_LIMIT, offset: 0, sort: "EXPECTED_START_TIME_DESC" });
    if (!Array.isArray(body)) throw new Error("prefect_run_response_invalid");
    return body.filter(isRecord).flatMap((r) => {
      const runId = typeof r.id === "string" && UUID.test(r.id) ? r.id : null;
      // A row for another deployment means the filter was not honoured: drop it.
      if (!runId || r.deployment_id !== id) return [];
      const state = typeof r.state_type === "string" ? r.state_type : "UNKNOWN";
      return [{ id: runId, state: str(r.state_name, 80) ?? state, normalized: STATES[state] ?? "unknown", startedAt: isoTime(r.start_time), endedAt: isoTime(r.end_time) }];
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
}
