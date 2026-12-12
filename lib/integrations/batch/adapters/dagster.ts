import { call, isRecord, isoTime, type SchedulerTransport } from "../schedulerHttp";
import { guarded, stoppableRun, RECENT_RUN_LIMIT, RUN_LIMIT, withLatestRuns, type NormalizedRunState, type SchedulerAdapter, type SchedulerJob, type SchedulerRun, type WriteGuard } from "../schedulerTypes";

/**
 * Dagster (Dagster+ or self-hosted). Fixed GraphQL documents only: callers
 * never send their own GraphQL. A job id is `location::repository::job`.
 * Run now = launchRun with empty run config; pause/resume stop or start the
 * job's schedule, and only when the job has exactly one schedule. Stop =
 * terminateRun on one of the job's runs that hasn't finished.
 */
const NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,199}$/;
const STATES: Record<string, NormalizedRunState> = { QUEUED: "queued", NOT_STARTED: "queued", MANAGED: "queued", STARTING: "running", STARTED: "running", CANCELING: "running", SUCCESS: "succeeded", FAILURE: "failed", CANCELED: "cancelled" };

export const DAGSTER_DOCUMENTS = Object.freeze({
  jobs: "query V19Jobs { repositoriesOrError { __typename ... on RepositoryConnection { nodes { name location { name } jobs { name description isJob schedules { name scheduleState { id status } } } } } } }",
  runs: "query V19Runs($filter: RunsFilter, $limit: Int) { runsOrError(filter: $filter, limit: $limit) { __typename ... on Runs { results { runId jobName repositoryOrigin { repositoryName repositoryLocationName } status startTime endTime } } } }",
  launch: "mutation V19Launch($params: ExecutionParams!) { launchRun(executionParams: $params) { __typename ... on LaunchRunSuccess { run { runId jobName } } } }",
  start: "mutation V19Start($selector: ScheduleSelector!) { startSchedule(scheduleSelector: $selector) { __typename ... on ScheduleStateResult { scheduleState { status } } } }",
  stop: "mutation V19Stop($id: String!) { stopRunningSchedule(id: $id) { __typename ... on ScheduleStateResult { scheduleState { status } } } }",
  terminate: "mutation V19Terminate($runId: String!) { terminateRun(runId: $runId) { __typename ... on TerminateRunSuccess { run { runId } } } }",
});

type Ref = { location: string; repository: string; job: string };

function toRun(r: Record<string, unknown>): SchedulerRun {
  const status = typeof r.status === "string" ? r.status : "UNKNOWN";
  return { id: String(r.runId).slice(0, 64), state: status, normalized: STATES[status] ?? "unknown", startedAt: typeof r.startTime === "number" ? isoTime(r.startTime * 1000) : null, endedAt: typeof r.endTime === "number" ? isoTime(r.endTime * 1000) : null };
}
type Found = Ref & { description: string | null; schedules: Array<{ name: string; id: string; status: string }> };

export class DagsterScheduler implements SchedulerAdapter {
  constructor(private readonly baseUrl: string, private readonly token: string, private readonly http: SchedulerTransport, private readonly guard?: WriteGuard) {}

  private async gql(name: keyof typeof DAGSTER_DOCUMENTS, variables: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const body = await call(this.http, "dagster", { method: "POST", url: `${this.baseUrl}/graphql`, headers: { "Dagster-Cloud-Api-Token": this.token }, body: { query: DAGSTER_DOCUMENTS[name], variables } });
    if (!isRecord(body) || !isRecord(body.data) || body.errors) throw new Error("dagster_response_invalid");
    return body.data;
  }
  static parseId(jobId: string): Ref {
    const parts = jobId.split("::");
    if (parts.length !== 3 || !parts.every((p) => NAME.test(p))) throw new Error("dagster_selection_invalid");
    return { location: parts[0], repository: parts[1], job: parts[2] };
  }

  private async inventory(): Promise<Found[]> {
    const data = await this.gql("jobs");
    const repos = isRecord(data.repositoriesOrError) && Array.isArray(data.repositoriesOrError.nodes) ? data.repositoriesOrError.nodes : null;
    if (!repos) throw new Error("dagster_job_response_invalid");
    const out: Found[] = [];
    for (const repo of repos.filter(isRecord)) {
      const repository = typeof repo.name === "string" ? repo.name : ""; const location = isRecord(repo.location) && typeof repo.location.name === "string" ? repo.location.name : "";
      if (!NAME.test(repository) || !NAME.test(location) || !Array.isArray(repo.jobs)) continue;
      for (const j of repo.jobs.filter(isRecord)) {
        // Asset-only "__ASSET_JOB" placeholders are not runnable jobs for this view.
        if (j.isJob !== true || typeof j.name !== "string" || !NAME.test(j.name) || j.name.startsWith("__")) continue;
        const schedules = (Array.isArray(j.schedules) ? j.schedules : []).filter(isRecord).flatMap((s) => isRecord(s.scheduleState) && typeof s.name === "string" && typeof s.scheduleState.id === "string" && typeof s.scheduleState.status === "string" ? [{ name: s.name, id: s.scheduleState.id, status: s.scheduleState.status }] : []);
        out.push({ location, repository, job: j.name, description: typeof j.description === "string" ? j.description.slice(0, 300) : null, schedules });
      }
    }
    return out.slice(0, 50);
  }
  private async find(jobId: string): Promise<Found> {
    const ref = DagsterScheduler.parseId(jobId);
    const found = (await this.inventory()).find((j) => j.location === ref.location && j.repository === ref.repository && j.job === ref.job);
    if (!found) throw new Error("dagster_job_not_found");
    return found;
  }

  private async results(filter: Record<string, unknown>, limit: number): Promise<Record<string, unknown>[]> {
    const data = await this.gql("runs", { filter, limit });
    const results = isRecord(data.runsOrError) && Array.isArray(data.runsOrError.results) ? data.runsOrError.results : null;
    if (!results) throw new Error("dagster_run_response_invalid");
    return results.filter(isRecord).filter((r) => typeof r.runId === "string");
  }

  async listJobs(): Promise<SchedulerJob[]> {
    const jobs: SchedulerJob[] = (await this.inventory()).map((j) => {
      const one = j.schedules.length === 1 ? j.schedules[0] : null;
      return { id: `${j.location}::${j.repository}::${j.job}`, name: j.job, paused: one ? one.status !== "RUNNING" : null, canTrigger: true, canPause: Boolean(one), detail: j.description ?? (j.schedules.length ? `${j.schedules.length} schedule${j.schedules.length === 1 ? "" : "s"}` : "No schedule") };
    });
    return withLatestRuns(jobs, async () => {
      const ids = new Set(jobs.map((j) => j.id));
      const byName = new Map<string, string[]>();
      for (const j of jobs) byName.set(j.name, [...(byName.get(j.name) ?? []), j.id]);
      // Dagster returns newest first. When it doesn't say which repository a run came
      // from, the run is only matched if exactly one job carries that name.
      return (await this.results({}, RECENT_RUN_LIMIT)).flatMap((r) => {
        const origin = isRecord(r.repositoryOrigin) ? r.repositoryOrigin : {};
        const name = typeof r.jobName === "string" ? r.jobName : "";
        const id = typeof origin.repositoryName === "string" ? `${origin.repositoryLocationName}::${origin.repositoryName}::${name}` : byName.get(name)?.length === 1 ? byName.get(name)![0] : null;
        return id && ids.has(id) ? [{ jobId: id, run: toRun(r) }] : [];
      });
    });
  }

  async listRuns(jobId: string): Promise<SchedulerRun[]> {
    const ref = DagsterScheduler.parseId(jobId);
    return (await this.results({ pipelineName: ref.job }, RUN_LIMIT)).flatMap((r) => {
      const origin = isRecord(r.repositoryOrigin) ? r.repositoryOrigin : {};
      if (r.jobName !== ref.job) return [];
      // The same job name can exist in two repositories; keep only this one when Dagster says which.
      if (typeof origin.repositoryName === "string" && (origin.repositoryName !== ref.repository || origin.repositoryLocationName !== ref.location)) return [];
      return [toRun(r)];
    });
  }

  async trigger(jobId: string) {
    const j = await this.find(jobId);
    await guarded(this.guard, "dagster");
    const data = await this.gql("launch", { params: { selector: { repositoryLocationName: j.location, repositoryName: j.repository, jobName: j.job }, runConfigData: {}, executionMetadata: { tags: [{ key: "v19/source", value: "v19" }] } } });
    const result = isRecord(data.launchRun) ? data.launchRun : {};
    const run = isRecord(result.run) ? result.run : {};
    if (result.__typename !== "LaunchRunSuccess" || typeof run.runId !== "string" || run.jobName !== j.job) throw new Error(result.__typename === "LaunchRunSuccess" ? "dagster_trigger_outcome_unknown" : "dagster_launch_refused");
    return { runId: run.runId };
  }

  async setPaused(jobId: string, paused: boolean) {
    const j = await this.find(jobId);
    if (j.schedules.length !== 1) throw new Error("dagster_pause_unsupported");
    const s = j.schedules[0];
    await guarded(this.guard, "dagster");
    const data = paused
      ? await this.gql("stop", { id: s.id })
      : await this.gql("start", { selector: { repositoryLocationName: j.location, repositoryName: j.repository, scheduleName: s.name } });
    const result = (paused ? data.stopRunningSchedule : data.startSchedule) as unknown;
    const status = isRecord(result) && isRecord(result.scheduleState) ? result.scheduleState.status : null;
    if (status !== (paused ? "STOPPED" : "RUNNING")) throw new Error("dagster_pause_outcome_unknown");
    return { paused };
  }

  async cancel(jobId: string, runId: string) {
    DagsterScheduler.parseId(jobId);
    if (!/^[A-Za-z0-9-]{1,64}$/.test(runId)) throw new Error("dagster_selection_invalid");
    await stoppableRun(this, jobId, runId, "dagster");
    await guarded(this.guard, "dagster");
    const data = await this.gql("terminate", { runId });
    const result = isRecord(data.terminateRun) ? data.terminateRun : {};
    const run = isRecord(result.run) ? result.run : {};
    if (result.__typename !== "TerminateRunSuccess") throw new Error(typeof result.__typename === "string" ? "dagster_cancel_refused" : "dagster_cancel_outcome_unknown");
    if (run.runId !== runId) throw new Error("dagster_cancel_outcome_unknown");
    return { runId, stopping: true as const };
  }
}
