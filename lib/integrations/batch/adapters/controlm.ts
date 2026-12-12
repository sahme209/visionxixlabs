import { call, isRecord, str, type SchedulerTransport } from "../schedulerHttp";
import { guarded, stoppableRun, JOB_LIMIT, RUN_LIMIT, type NormalizedRunState, type SchedulerAdapter, type SchedulerJob, type SchedulerRun, type WriteGuard } from "../schedulerTypes";

/**
 * BMC Control-M (self-hosted or Helix Control-M) through the Automation API
 * with an API key (`x-api-key`). A job id is `server::folder::job`.
 *
 * Run now orders the job from its deployed folder ignoring its scheduling
 * criteria (`ignoreCriteria`), which is how Control-M runs a job on demand.
 * Control-M pauses individual job runs rather than schedules, so pause =
 * Hold and resume = Free on the job's latest run that has not ended. Stop
 * is Kill on one of the job's runs that has not ended.
 */
const PART = /^[^:/\\\x00-\x1f]{1,128}$/;
const RUN_ID = /^[A-Za-z0-9_.-]{1,64}:[A-Za-z0-9]{1,20}$/;
type Ref = { ctm: string; folder: string; job: string };

function normalize(status: string): NormalizedRunState {
  if (status === "Ended OK") return "succeeded";
  if (status === "Ended Not OK") return "failed";
  if (status === "Executing") return "running";
  if (/^Wait/.test(status)) return "queued";
  return "unknown";
}
/** Control-M times are `yyyyMMddHHmmss` in the server's zone; shown as-is, never re-zoned. */
function ctmTime(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{14}$/.test(v)) return null;
  return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}T${v.slice(8, 10)}:${v.slice(10, 12)}:${v.slice(12, 14)}`;
}

const newestRow = (a: Record<string, unknown>, b: Record<string, unknown>) => String(b.orderDate ?? "").localeCompare(String(a.orderDate ?? "")) || String(b.startTime ?? "").localeCompare(String(a.startTime ?? ""));
function toRun(r: Record<string, unknown>): SchedulerRun {
  const status = typeof r.status === "string" ? r.status.slice(0, 60) : "Unknown";
  return { id: r.jobId as string, state: r.held === true ? `${status} (held)` : status, normalized: normalize(status), startedAt: ctmTime(r.startTime), endedAt: ctmTime(r.endTime) };
}

export class ControlMScheduler implements SchedulerAdapter {
  constructor(private readonly baseUrl: string, private readonly apiKey: string, private readonly http: SchedulerTransport, private readonly guard?: WriteGuard) {}
  private req(method: "GET" | "POST", path: string, body?: unknown) {
    return call(this.http, "controlm", { method, url: `${this.baseUrl}${path}`, headers: { "x-api-key": this.apiKey }, ...(body === undefined ? {} : { body }) });
  }
  static parseId(jobId: string): Ref {
    const parts = jobId.split("::");
    if (parts.length !== 3 || !parts.every((p) => PART.test(p))) throw new Error("controlm_selection_invalid");
    return { ctm: parts[0], folder: parts[1], job: parts[2] };
  }
  private async statuses(query: string): Promise<Record<string, unknown>[]> {
    const body = await this.req("GET", `/run/jobs/status?${query}`);
    if (!isRecord(body)) throw new Error("controlm_response_invalid");
    return Array.isArray(body.statuses) ? body.statuses.filter(isRecord) : [];
  }
  private runsFor(ref: Ref) {
    const q = new URLSearchParams({ ctm: ref.ctm, folder: ref.folder, jobname: ref.job, limit: String(RUN_LIMIT) });
    return this.statuses(q.toString()).then((rows) => rows.filter((r) => r.ctm === ref.ctm && r.folder === ref.folder && r.name === ref.job && typeof r.jobId === "string" && RUN_ID.test(r.jobId)).sort(newestRow));
  }

  async listJobs(): Promise<SchedulerJob[]> {
    // One status read gives both the jobs and each job's runs, so the latest run
    // costs no extra call. Pause/hold follows the newest run that hasn't ended,
    // the same run Hold and Free act on.
    const rows = await this.statuses(`limit=500`);
    const runs = new Map<string, Record<string, unknown>[]>();
    const jobs = new Map<string, SchedulerJob>();
    for (const r of rows) {
      const ctm = str(r.ctm, 128); const folder = str(r.folder, 128); const name = str(r.name, 128);
      if (!ctm || !folder || !name || !PART.test(ctm) || !PART.test(folder) || !PART.test(name) || r.type === "Folder" || r.deleted === true) continue;
      const id = `${ctm}::${folder}::${name}`;
      if (!jobs.has(id)) {
        if (jobs.size >= JOB_LIMIT) continue;
        jobs.set(id, { id, name, paused: null, canTrigger: true, canPause: false, detail: `${folder} on ${ctm}` });
      }
      if (typeof r.jobId === "string" && RUN_ID.test(r.jobId)) runs.set(id, [...(runs.get(id) ?? []), r]);
    }
    return [...jobs.values()].map((job) => {
      const mine = (runs.get(job.id) ?? []).sort(newestRow);
      const open = mine.find((r) => typeof r.status === "string" && !/^Ended/.test(r.status));
      return { ...job, paused: open ? open.held === true : null, canPause: Boolean(open), lastRun: mine[0] ? toRun(mine[0]) : null };
    });
  }

  async listRuns(jobId: string): Promise<SchedulerRun[]> {
    return (await this.runsFor(ControlMScheduler.parseId(jobId))).map(toRun);
  }

  async trigger(jobId: string) {
    const ref = ControlMScheduler.parseId(jobId);
    await guarded(this.guard, "controlm");
    const body = await this.req("POST", "/run/order", { ctm: ref.ctm, folder: ref.folder, jobs: ref.job, ignoreCriteria: "true" });
    if (!isRecord(body) || typeof body.runId !== "string" || !body.runId) throw new Error("controlm_trigger_outcome_unknown");
    return { runId: body.runId.slice(0, 80) };
  }

  async setPaused(jobId: string, paused: boolean) {
    const latest = (await this.runsFor(ControlMScheduler.parseId(jobId))).find((r) => typeof r.status === "string" && !/^Ended/.test(r.status));
    if (!latest) throw new Error("controlm_pause_unsupported");
    await guarded(this.guard, "controlm");
    await this.req("POST", `/run/job/${encodeURIComponent(latest.jobId as string)}/${paused ? "hold" : "free"}`);
    return { paused };
  }

  async cancel(jobId: string, runId: string) {
    ControlMScheduler.parseId(jobId);
    if (!RUN_ID.test(runId)) throw new Error("controlm_selection_invalid");
    await stoppableRun(this, jobId, runId, "controlm");
    await guarded(this.guard, "controlm");
    await this.req("POST", `/run/job/${encodeURIComponent(runId)}/kill`);
    return { runId, stopping: true as const };
  }
}
