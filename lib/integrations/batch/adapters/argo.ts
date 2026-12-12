import { call, isRecord, isoTime, type SchedulerTransport } from "../schedulerHttp";
import { guarded, stoppableRun, JOB_LIMIT, newestFirst, RECENT_RUN_LIMIT, RUN_LIMIT, withLatestRuns, type NormalizedRunState, type SchedulerAdapter, type SchedulerJob, type SchedulerRun, type WriteGuard } from "../schedulerTypes";

/**
 * Argo Workflows, one namespace. Jobs are CronWorkflows (`cron:<name>`, can
 * run now and be suspended) and WorkflowTemplates (`template:<name>`, run now
 * only). Run now uses Argo's own submit endpoint, so the workflow is exactly
 * the stored definition; V19 never sends a workflow spec or parameters.
 * Stop uses Argo's stop endpoint, which still runs the workflow's exit handlers.
 */
const DNS = /^[a-z0-9]([-a-z0-9.]{0,251}[a-z0-9])?$/;
const LABEL = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
const STATES: Record<string, NormalizedRunState> = { Pending: "queued", Running: "running", Succeeded: "succeeded", Failed: "failed", Error: "failed" };
type Ref = { kind: "cron" | "template"; name: string };
const CRON_LABEL = "workflows.argoproj.io/cron-workflow";
const TEMPLATE_LABEL = "workflows.argoproj.io/workflow-template";
const RUN_FIELDS = "fields=items.metadata.name,items.metadata.labels,items.status.phase,items.status.startedAt,items.status.finishedAt";

export class ArgoScheduler implements SchedulerAdapter {
  constructor(private readonly baseUrl: string, private readonly namespace: string, private readonly token: string, private readonly http: SchedulerTransport, private readonly guard?: WriteGuard) {
    if (!LABEL.test(namespace)) throw new Error("argo_namespace_invalid");
  }
  private req(method: "GET" | "POST" | "PUT", path: string, body?: unknown) {
    return call(this.http, "argo", { method, url: `${this.baseUrl}/api/v1/${path}`, headers: { authorization: `Bearer ${this.token}` }, ...(body === undefined ? {} : { body }) });
  }
  static parseId(jobId: string): Ref {
    const m = jobId.match(/^(cron|template):(.+)$/);
    if (!m || !DNS.test(m[2]) || m[2].length > 253) throw new Error("argo_selection_invalid");
    return { kind: m[1] as Ref["kind"], name: m[2] };
  }
  private items(body: unknown): Record<string, unknown>[] {
    if (!isRecord(body)) throw new Error("argo_response_invalid");
    return Array.isArray(body.items) ? body.items.filter(isRecord) : [];
  }

  async listJobs(): Promise<SchedulerJob[]> {
    const ns = this.namespace;
    const [crons, templates] = await Promise.all([this.req("GET", `cron-workflows/${ns}`), this.req("GET", `workflow-templates/${ns}?listOptions.limit=${JOB_LIMIT}`)]);
    const jobs: SchedulerJob[] = [];
    for (const c of this.items(crons)) {
      const meta = isRecord(c.metadata) ? c.metadata : {}; const spec = isRecord(c.spec) ? c.spec : {};
      if (typeof meta.name !== "string" || !DNS.test(meta.name) || meta.namespace !== ns) continue;
      const schedule = typeof spec.schedule === "string" ? spec.schedule : Array.isArray(spec.schedules) ? spec.schedules.filter((s) => typeof s === "string").join(", ") : "";
      jobs.push({ id: `cron:${meta.name}`, name: meta.name, paused: spec.suspend === true, canTrigger: true, canPause: true, detail: schedule ? `Cron workflow · ${schedule.slice(0, 120)}` : "Cron workflow" });
    }
    for (const t of this.items(templates)) {
      const meta = isRecord(t.metadata) ? t.metadata : {};
      if (typeof meta.name !== "string" || !DNS.test(meta.name) || meta.namespace !== ns) continue;
      jobs.push({ id: `template:${meta.name}`, name: meta.name, paused: null, canTrigger: true, canPause: false, detail: "Workflow template" });
    }
    const listed = jobs.slice(0, JOB_LIMIT);
    const ids = new Set(listed.map((j) => j.id));
    return withLatestRuns(listed, async () => {
      // A workflow made from a cron workflow carries both labels; the cron one wins.
      const tagged = this.items(await this.req("GET", `workflows/${ns}?listOptions.limit=${RECENT_RUN_LIMIT}&${RUN_FIELDS}`)).flatMap((w) => {
        const run = this.toRun(w); const labels = this.labels(w);
        const id = typeof labels[CRON_LABEL] === "string" ? `cron:${labels[CRON_LABEL]}` : typeof labels[TEMPLATE_LABEL] === "string" ? `template:${labels[TEMPLATE_LABEL]}` : null;
        return run && id && ids.has(id) ? [{ jobId: id, run }] : [];
      });
      return tagged.sort((a, b) => newestFirst(a.run, b.run));
    });
  }

  private labels(w: Record<string, unknown>): Record<string, unknown> {
    const meta = isRecord(w.metadata) ? w.metadata : {};
    return isRecord(meta.labels) ? meta.labels : {};
  }
  private toRun(w: Record<string, unknown>): SchedulerRun | null {
    const meta = isRecord(w.metadata) ? w.metadata : {}; const status = isRecord(w.status) ? w.status : {};
    if (typeof meta.name !== "string") return null;
    const phase = typeof status.phase === "string" ? status.phase : "Pending";
    return { id: meta.name, state: phase, normalized: STATES[phase] ?? "unknown", startedAt: isoTime(status.startedAt), endedAt: isoTime(status.finishedAt) };
  }

  async listRuns(jobId: string): Promise<SchedulerRun[]> {
    const ref = ArgoScheduler.parseId(jobId);
    const label = ref.kind === "cron" ? CRON_LABEL : TEMPLATE_LABEL;
    const selector = encodeURIComponent(`${label}=${ref.name}`);
    const body = await this.req("GET", `workflows/${this.namespace}?listOptions.labelSelector=${selector}&listOptions.limit=${RUN_LIMIT}&${RUN_FIELDS}`);
    return this.items(body).flatMap((w) => {
      const run = this.labels(w)[label] === ref.name ? this.toRun(w) : null;
      return run ? [run] : [];
    }).sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));
  }

  async trigger(jobId: string) {
    const ref = ArgoScheduler.parseId(jobId);
    await guarded(this.guard, "argo");
    const body = await this.req("POST", `workflows/${this.namespace}/submit`, { namespace: this.namespace, resourceKind: ref.kind === "cron" ? "CronWorkflow" : "WorkflowTemplate", resourceName: ref.name, submitOptions: { labels: "v19.dev/source=v19" } });
    const meta = isRecord(body) && isRecord(body.metadata) ? body.metadata : {};
    if (typeof meta.name !== "string" || meta.namespace !== this.namespace) throw new Error("argo_trigger_outcome_unknown");
    return { runId: meta.name };
  }

  async setPaused(jobId: string, paused: boolean) {
    const ref = ArgoScheduler.parseId(jobId);
    if (ref.kind !== "cron") throw new Error("argo_pause_unsupported");
    await guarded(this.guard, "argo");
    const body = await this.req("PUT", `cron-workflows/${this.namespace}/${ref.name}/${paused ? "suspend" : "resume"}`, { namespace: this.namespace, name: ref.name });
    const spec = isRecord(body) && isRecord(body.spec) ? body.spec : {};
    if ((spec.suspend === true) !== paused) throw new Error("argo_pause_outcome_unknown");
    return { paused };
  }

  async cancel(jobId: string, runId: string) {
    ArgoScheduler.parseId(jobId);
    if (!DNS.test(runId)) throw new Error("argo_selection_invalid");
    await stoppableRun(this, jobId, runId, "argo");
    await guarded(this.guard, "argo");
    const body = await this.req("PUT", `workflows/${this.namespace}/${runId}/stop`, { namespace: this.namespace, name: runId });
    const meta = isRecord(body) && isRecord(body.metadata) ? body.metadata : {};
    if (meta.name !== runId || meta.namespace !== this.namespace) throw new Error("argo_cancel_outcome_unknown");
    return { runId, stopping: true as const };
  }
}
