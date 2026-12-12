import { call, isRecord, isoTime, type SchedulerTransport } from "../schedulerHttp";
import { guarded, stoppableRun, JOB_LIMIT, newestFirst, RUN_LIMIT, withLatestRuns, type NormalizedRunState, type SchedulerAdapter, type SchedulerJob, type SchedulerRun, type WriteGuard } from "../schedulerTypes";

/**
 * Kubernetes CronJobs, one namespace, through the Kubernetes API with a
 * namespaced service-account token. Run now creates a Job from the CronJob's
 * own job template (what `kubectl create job --from=cronjob/<name>` does),
 * owned by the CronJob; pause/resume set `spec.suspend`. Stop suspends one
 * running Job the CronJob owns (Kubernetes then ends its pods; the Job object
 * stays, marked Suspended, so its history is kept). V19 never sends an
 * image, command or spec of its own.
 */
const LABEL = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
const DNS = /^[a-z0-9]([-a-z0-9.]{0,251}[a-z0-9])?$/;

function jobState(status: Record<string, unknown>): { state: string; normalized: NormalizedRunState } {
  const conditions = Array.isArray(status.conditions) ? status.conditions.filter(isRecord) : [];
  const has = (type: string) => conditions.some((c) => c.type === type && c.status === "True");
  if (has("Complete")) return { state: "Complete", normalized: "succeeded" };
  if (has("Failed")) return { state: "Failed", normalized: "failed" };
  if (has("Suspended")) return { state: "Suspended", normalized: "queued" };
  if (Number(status.active) > 0) return { state: "Active", normalized: "running" };
  return { state: "Pending", normalized: "queued" };
}

export class KubernetesCronJobScheduler implements SchedulerAdapter {
  constructor(private readonly baseUrl: string, private readonly namespace: string, private readonly token: string, private readonly http: SchedulerTransport, private readonly guard?: WriteGuard) {
    if (!LABEL.test(namespace)) throw new Error("kubernetes_namespace_invalid");
  }
  private req(method: "GET" | "POST" | "PATCH", path: string, body?: unknown, contentType?: string) {
    return call(this.http, "kubernetes", { method, url: `${this.baseUrl}/apis/batch/v1/namespaces/${this.namespace}/${path}`, headers: { authorization: `Bearer ${this.token}`, ...(contentType ? { "content-type": contentType } : {}) }, ...(body === undefined ? {} : { body }) });
  }
  private name(jobId: string) { if (!DNS.test(jobId) || jobId.length > 52) throw new Error("kubernetes_selection_invalid"); return jobId; }
  private items(body: unknown) { if (!isRecord(body) || !Array.isArray(body.items)) throw new Error("kubernetes_response_invalid"); return body.items.filter(isRecord); }
  private async cronJob(name: string): Promise<Record<string, unknown>> {
    const body = await this.req("GET", `cronjobs/${name}`);
    const meta = isRecord(body) && isRecord(body.metadata) ? body.metadata : {};
    if (!isRecord(body) || meta.name !== name || meta.namespace !== this.namespace || typeof meta.uid !== "string") throw new Error("kubernetes_response_invalid");
    return body;
  }

  async listJobs(): Promise<SchedulerJob[]> {
    const body = await this.req("GET", `cronjobs?limit=${JOB_LIMIT}`);
    const jobs: SchedulerJob[] = this.items(body).flatMap((c) => {
      const meta = isRecord(c.metadata) ? c.metadata : {}; const spec = isRecord(c.spec) ? c.spec : {};
      if (typeof meta.name !== "string" || !DNS.test(meta.name)) return [];
      return [{ id: meta.name, name: meta.name, paused: spec.suspend === true, canTrigger: true, canPause: true, detail: typeof spec.schedule === "string" ? `Schedule ${spec.schedule.slice(0, 80)}${typeof spec.timeZone === "string" ? ` (${spec.timeZone.slice(0, 40)})` : ""}` : null }];
    });
    const names = new Set(jobs.map((j) => j.id));
    return withLatestRuns(jobs, async () => (await this.ownedJobs()).filter((t) => names.has(t.jobId)));
  }

  /** Jobs in the namespace that a CronJob owns, newest first: one read for every CronJob. */
  private async ownedJobs(): Promise<Array<{ jobId: string; run: SchedulerRun }>> {
    const body = await this.req("GET", "jobs?limit=200");
    return this.items(body).flatMap((j) => {
      const meta = isRecord(j.metadata) ? j.metadata : {};
      const owner = (Array.isArray(meta.ownerReferences) ? meta.ownerReferences.filter(isRecord) : []).find((o) => o.kind === "CronJob" && typeof o.name === "string");
      if (typeof meta.name !== "string" || !owner) return [];
      const status = isRecord(j.status) ? j.status : {};
      return [{ jobId: owner.name as string, run: { id: meta.name, ...jobState(status), startedAt: isoTime(status.startTime) ?? isoTime(meta.creationTimestamp), endedAt: isoTime(status.completionTime) } }];
    }).sort((a, b) => newestFirst(a.run, b.run));
  }

  async listRuns(jobId: string): Promise<SchedulerRun[]> {
    const name = this.name(jobId);
    return (await this.ownedJobs()).filter((t) => t.jobId === name).map((t) => t.run).slice(0, RUN_LIMIT);
  }

  async trigger(jobId: string) {
    const name = this.name(jobId);
    const cron = await this.cronJob(name);
    const meta = cron.metadata as Record<string, unknown>;
    const spec = isRecord(cron.spec) ? cron.spec : {}; const template = isRecord(spec.jobTemplate) ? spec.jobTemplate : null;
    if (!template || !isRecord(template.spec)) throw new Error("kubernetes_job_template_missing");
    const templateMeta = isRecord(template.metadata) ? template.metadata : {};
    const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
    const jobName = `${name}-v19-${stamp}`.slice(0, 63).replace(/-+$/, "");
    await guarded(this.guard, "kubernetes");
    const created = await this.req("POST", "jobs", {
      apiVersion: "batch/v1", kind: "Job",
      metadata: {
        name: jobName, namespace: this.namespace,
        labels: { ...(isRecord(templateMeta.labels) ? templateMeta.labels : {}), "v19.dev/source": "v19" },
        annotations: { ...(isRecord(templateMeta.annotations) ? templateMeta.annotations : {}), "cronjob.kubernetes.io/instantiate": "manual" },
        ownerReferences: [{ apiVersion: "batch/v1", kind: "CronJob", name, uid: meta.uid, controller: true }],
      },
      spec: template.spec,
    });
    const createdMeta = isRecord(created) && isRecord(created.metadata) ? created.metadata : {};
    if (createdMeta.name !== jobName) throw new Error("kubernetes_trigger_outcome_unknown");
    return { runId: jobName };
  }

  async setPaused(jobId: string, paused: boolean) {
    const name = this.name(jobId);
    await guarded(this.guard, "kubernetes");
    const body = await this.req("PATCH", `cronjobs/${name}`, { spec: { suspend: paused } }, "application/merge-patch+json");
    const spec = isRecord(body) && isRecord(body.spec) ? body.spec : {};
    if ((spec.suspend === true) !== paused) throw new Error("kubernetes_pause_outcome_unknown");
    return { paused };
  }

  async cancel(jobId: string, runId: string) {
    this.name(jobId);
    if (!DNS.test(runId) || runId.length > 63) throw new Error("kubernetes_selection_invalid");
    await stoppableRun(this, jobId, runId, "kubernetes");
    await guarded(this.guard, "kubernetes");
    const body = await this.req("PATCH", `jobs/${runId}`, { spec: { suspend: true } }, "application/merge-patch+json");
    const meta = isRecord(body) && isRecord(body.metadata) ? body.metadata : {}; const spec = isRecord(body) && isRecord(body.spec) ? body.spec : {};
    if (meta.name !== runId || spec.suspend !== true) throw new Error("kubernetes_cancel_outcome_unknown");
    return { runId, stopping: true as const };
  }
}
