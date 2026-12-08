import { describe, expect, it, vi } from "vitest";
import type { SchedulerRequest, SchedulerTransport } from "../schedulerHttp";
import { PrefectScheduler } from "../adapters/prefect";
import { DagsterScheduler } from "../adapters/dagster";
import { ArgoScheduler } from "../adapters/argo";
import { ControlMScheduler } from "../adapters/controlm";
import { DatabricksScheduler } from "../adapters/databricks";
import { KubernetesCronJobScheduler } from "../adapters/kubernetes";

/** A scripted transport: each handler matches "METHOD path-fragment" and returns a body. */
function script(routes: Array<[string, unknown, number?]>) {
  const calls: SchedulerRequest[] = [];
  const transport: SchedulerTransport = vi.fn(async (req) => {
    calls.push(req);
    const hit = routes.find(([key]) => { const [m, frag] = key.split(" "); return m === req.method && req.url.includes(frag); });
    if (!hit) throw new Error(`unexpected ${req.method} ${req.url}`);
    return { status: hit[2] ?? 200, body: hit[1] };
  });
  return { transport, calls };
}
const allow = async () => {};
const P = "11111111-1111-4111-8111-111111111111";
const R = "22222222-2222-4222-8222-222222222222";

describe("every adapter refuses writes without a guard, before any request", () => {
  const { transport, calls } = script([]);
  const adapters = [
    () => new PrefectScheduler("https://p/api", "t", transport).trigger(P),
    () => new ArgoScheduler("https://a", "batch", "t", transport).trigger("cron:x"),
    () => new ControlMScheduler("https://c/automation-api", "t", transport).trigger("s::f::j"),
    () => new DatabricksScheduler("https://d", "t", transport).trigger("12"),
    () => new KubernetesCronJobScheduler("https://k", "batch", "t", transport).setPaused("x", true),
  ];
  it.each(adapters.map((fn, i) => [i, fn]))("adapter %i", async (_i, fn) => {
    await expect((fn as () => Promise<unknown>)()).rejects.toThrow(/_action_authority_unavailable$/);
    expect(calls).toHaveLength(0);
  });
  it("a guard that throws stops the write", async () => {
    const s = script([["POST create_flow_run", { id: R, deployment_id: P }]]);
    const refuse = async () => { throw new Error("batch_action_authority_unavailable"); };
    await expect(new PrefectScheduler("https://p/api", "t", s.transport, refuse).trigger(P)).rejects.toThrow("batch_action_authority_unavailable");
    expect(s.calls).toHaveLength(0);
  });
});

describe("Prefect", () => {
  it("lists deployments and maps run states, dropping rows for other deployments", async () => {
    const { transport } = script([
      ["POST /deployments/filter", [{ id: P, name: "ledger", paused: false, schedules: [{}] }, { id: "bad", name: "x" }]],
      ["POST /flow_runs/filter", [{ id: R, deployment_id: P, state_type: "COMPLETED", state_name: "Completed", start_time: "2026-12-06T01:00:00Z" }, { id: R.replace("2222", "3333"), deployment_id: "other", state_type: "FAILED" }]],
    ]);
    const s = new PrefectScheduler("https://p/api", "t", transport);
    expect(await s.listJobs()).toEqual([{ id: P, name: "ledger", paused: false, canTrigger: true, canPause: true, detail: "1 schedule", lastRun: { id: R, state: "Completed", normalized: "succeeded", startedAt: "2026-12-06T01:00:00.000Z", endedAt: null } }]);
    expect(await s.listRuns(P)).toEqual([{ id: R, state: "Completed", normalized: "succeeded", startedAt: "2026-12-06T01:00:00.000Z", endedAt: null }]);
  });
  it("runs a deployment and confirms the run belongs to it", async () => {
    const ok = script([["POST create_flow_run", { id: R, deployment_id: P }]]);
    expect(await new PrefectScheduler("https://p/api", "t", ok.transport, allow).trigger(P)).toEqual({ runId: R });
    expect(ok.calls[0].body).toEqual({ tags: ["v19"] });
    const wrong = script([["POST create_flow_run", { id: R, deployment_id: "other" }]]);
    await expect(new PrefectScheduler("https://p/api", "t", wrong.transport, allow).trigger(P)).rejects.toThrow("prefect_trigger_outcome_unknown");
  });
  it("pauses and re-reads the deployment to confirm", async () => {
    const { transport, calls } = script([["POST pause_deployment", null], ["GET /deployments/", { id: P, paused: true }]]);
    expect(await new PrefectScheduler("https://p/api", "t", transport, allow).setPaused(P, true)).toEqual({ paused: true });
    expect(calls.map((c) => c.method)).toEqual(["POST", "GET"]);
  });
  it("rejects ids that are not deployment UUIDs", async () => {
    await expect(new PrefectScheduler("https://p/api", "t", script([]).transport, allow).trigger("../x")).rejects.toThrow("prefect_selection_invalid");
  });
});

describe("Dagster", () => {
  const inventory = { data: { repositoriesOrError: { nodes: [{ name: "repo", location: { name: "loc" }, jobs: [
    { name: "ledger", isJob: true, description: "Close", schedules: [{ name: "ledger_schedule", scheduleState: { id: "sid", status: "RUNNING" } }] },
    { name: "__ASSET_JOB", isJob: true, schedules: [] },
  ] }] } } };
  it("lists jobs with schedule state and skips asset placeholders", async () => {
    const s = new DagsterScheduler("https://d", "t", script([["POST /graphql", inventory]]).transport);
    expect(await s.listJobs()).toEqual([{ id: "loc::repo::ledger", name: "ledger", paused: false, canTrigger: true, canPause: true, detail: "Close" }]);
  });
  it("launches with empty run config and stops the one schedule to pause", async () => {
    const launch = { data: { launchRun: { __typename: "LaunchRunSuccess", run: { runId: R, jobName: "ledger" } } } };
    const stop = { data: { stopRunningSchedule: { __typename: "ScheduleStateResult", scheduleState: { status: "STOPPED" } } } };
    let n = 0; const bodies = [inventory, launch, inventory, stop];
    const calls: SchedulerRequest[] = [];
    const transport: SchedulerTransport = async (req) => { calls.push(req); return { status: 200, body: bodies[n++] }; };
    const s = new DagsterScheduler("https://d", "t", transport, allow);
    expect(await s.trigger("loc::repo::ledger")).toEqual({ runId: R });
    expect((calls[1].body as { variables: { params: { runConfigData: unknown } } }).variables.params.runConfigData).toEqual({});
    expect(await s.setPaused("loc::repo::ledger", true)).toEqual({ paused: true });
    expect((calls[3].body as { variables: unknown }).variables).toEqual({ id: "sid" });
  });
  it("refuses a launch Dagster did not accept", async () => {
    let n = 0; const bodies = [inventory, { data: { launchRun: { __typename: "InvalidStepError" } } }];
    const s = new DagsterScheduler("https://d", "t", async () => ({ status: 200, body: bodies[n++] }), allow);
    await expect(s.trigger("loc::repo::ledger")).rejects.toThrow("dagster_launch_refused");
  });
});

describe("Argo Workflows", () => {
  it("lists cron workflows and templates in the namespace only", async () => {
    const s = new ArgoScheduler("https://a", "batch", "t", script([
      ["GET cron-workflows/batch", { items: [{ metadata: { name: "ledger", namespace: "batch" }, spec: { schedule: "0 2 * * *", suspend: true } }, { metadata: { name: "other", namespace: "prod" }, spec: {} }] }],
      ["GET workflow-templates/batch", { items: [{ metadata: { name: "risk", namespace: "batch" } }] }],
    ]).transport);
    expect((await s.listJobs()).map((j) => [j.id, j.paused, j.canPause])).toEqual([["cron:ledger", true, true], ["template:risk", null, false]]);
  });
  it("submits the stored definition and suspends cron workflows only", async () => {
    const { transport, calls } = script([["POST workflows/batch/submit", { metadata: { name: "risk-abc", namespace: "batch" } }], ["PUT cron-workflows/batch/ledger/suspend", { spec: { suspend: true } }]]);
    const s = new ArgoScheduler("https://a", "batch", "t", transport, allow);
    expect(await s.trigger("template:risk")).toEqual({ runId: "risk-abc" });
    expect(calls[0].body).toMatchObject({ resourceKind: "WorkflowTemplate", resourceName: "risk" });
    expect(await s.setPaused("cron:ledger", true)).toEqual({ paused: true });
    await expect(s.setPaused("template:risk", true)).rejects.toThrow("argo_pause_unsupported");
  });
});

describe("Control-M", () => {
  const statuses = { statuses: [
    { jobId: "srv:00a1", ctm: "srv", folder: "EOD", name: "ledger", type: "Command", status: "Wait Condition", held: false, orderDate: "261206", startTime: "" },
    { jobId: "srv:009z", ctm: "srv", folder: "EOD", name: "ledger", type: "Command", status: "Ended OK", orderDate: "261205", startTime: "20261205020000", endTime: "20261205020500" },
    { jobId: "srv:0001", ctm: "srv", folder: "EOD", name: "EOD", type: "Folder", status: "Executing" },
  ] };
  it("groups job instances into jobs and reads runs", async () => {
    const s = new ControlMScheduler("https://c/automation-api", "k", script([["GET /run/jobs/status", statuses]]).transport);
    expect(await s.listJobs()).toEqual([{ id: "srv::EOD::ledger", name: "ledger", paused: false, canTrigger: true, canPause: true, detail: "EOD on srv", lastRun: { id: "srv:00a1", state: "Wait Condition", normalized: "queued", startedAt: null, endedAt: null } }]);
    const runs = await s.listRuns("srv::EOD::ledger");
    expect(runs.map((r) => [r.id, r.normalized, r.startedAt])).toEqual([["srv:00a1", "queued", null], ["srv:009z", "succeeded", "2026-12-05T02:00:00"]]);
  });
  it("orders a job ignoring criteria, and holds the latest open run to pause", async () => {
    const { transport, calls } = script([["POST /run/order", { runId: "run-1" }], ["GET /run/jobs/status", statuses], ["POST /run/job/srv%3A00a1/hold", { message: "ok" }]]);
    const s = new ControlMScheduler("https://c/automation-api", "k", transport, allow);
    expect(await s.trigger("srv::EOD::ledger")).toEqual({ runId: "run-1" });
    expect(calls[0].body).toEqual({ ctm: "srv", folder: "EOD", jobs: "ledger", ignoreCriteria: "true" });
    expect(calls[0].headers).toEqual({ "x-api-key": "k" });
    expect(await s.setPaused("srv::EOD::ledger", true)).toEqual({ paused: true });
  });
});

describe("Databricks Jobs", () => {
  const job = { job_id: 12, settings: { name: "ledger", schedule: { quartz_cron_expression: "0 0 2 * * ?", timezone_id: "UTC", pause_status: "UNPAUSED" } } };
  it("lists jobs and maps run lifecycle and result states", async () => {
    const s = new DatabricksScheduler("https://d", "t", script([
      ["GET jobs/list", { jobs: [job, { job_id: 13, settings: { name: "adhoc" } }] }],
      ["GET runs/list", { runs: [{ job_id: 12, run_id: 7, state: { life_cycle_state: "TERMINATED", result_state: "SUCCESS" }, start_time: 1764986400000, end_time: 1764986460000 }, { job_id: 12, run_id: 8, state: { life_cycle_state: "RUNNING" }, start_time: 1764986400000, end_time: 0 }] }],
    ]).transport);
    expect((await s.listJobs()).map((j) => [j.id, j.paused, j.canPause])).toEqual([["12", false, true], ["13", null, false]]);
    expect((await s.listRuns("12")).map((r) => [r.id, r.normalized, r.endedAt === null])).toEqual([["7", "succeeded", false], ["8", "running", true]]);
  });
  it("pauses by re-sending the whole schedule block with PAUSED", async () => {
    let gets = 0;
    const calls: SchedulerRequest[] = [];
    const transport: SchedulerTransport = async (req) => {
      calls.push(req);
      if (req.method === "GET") return { status: 200, body: gets++ === 0 ? job : { ...job, settings: { ...job.settings, schedule: { ...job.settings.schedule, pause_status: "PAUSED" } } } };
      return { status: 200, body: {} };
    };
    expect(await new DatabricksScheduler("https://d", "t", transport, allow).setPaused("12", true)).toEqual({ paused: true });
    expect(calls[1].body).toEqual({ job_id: 12, new_settings: { schedule: { quartz_cron_expression: "0 0 2 * * ?", timezone_id: "UTC", pause_status: "PAUSED" } } });
  });
  it("runs a job now without parameter overrides", async () => {
    const { transport, calls } = script([["POST jobs/run-now", { run_id: 99 }]]);
    expect(await new DatabricksScheduler("https://d", "t", transport, allow).trigger("12")).toEqual({ runId: "99" });
    expect(calls[0].body).toEqual({ job_id: 12 });
  });
});

describe("Kubernetes CronJobs", () => {
  const cron = { metadata: { name: "settle", namespace: "batch", uid: "u-1" }, spec: { schedule: "0 3 * * *", suspend: false, jobTemplate: { metadata: { labels: { app: "s" } }, spec: { template: { spec: { containers: [{ name: "m", image: "alpine" }] } } } } } };
  it("creates a Job from the CronJob's own template, owned by the CronJob", async () => {
    const calls: SchedulerRequest[] = [];
    const transport: SchedulerTransport = async (req) => { calls.push(req); return req.method === "GET" ? { status: 200, body: cron } : { status: 201, body: { metadata: { name: (req.body as { metadata: { name: string } }).metadata.name } } }; };
    const { runId } = await new KubernetesCronJobScheduler("https://k", "batch", "t", transport, allow).trigger("settle");
    expect(runId).toMatch(/^settle-v19-\d{14}$/);
    const body = calls[1].body as { metadata: { ownerReferences: unknown[]; annotations: Record<string, string> }; spec: unknown };
    expect(body.spec).toEqual(cron.spec.jobTemplate.spec);
    expect(body.metadata.ownerReferences).toEqual([{ apiVersion: "batch/v1", kind: "CronJob", name: "settle", uid: "u-1", controller: true }]);
    expect(body.metadata.annotations["cronjob.kubernetes.io/instantiate"]).toBe("manual");
  });
  it("suspends with a merge patch and lists only Jobs owned by the CronJob", async () => {
    const { transport, calls } = script([
      ["PATCH cronjobs/settle", { spec: { suspend: true } }],
      ["GET jobs?limit", { items: [
        { metadata: { name: "settle-1", ownerReferences: [{ kind: "CronJob", name: "settle" }] }, status: { startTime: "2026-12-06T03:00:00Z", conditions: [{ type: "Complete", status: "True" }] } },
        { metadata: { name: "other-1", ownerReferences: [{ kind: "CronJob", name: "other" }] }, status: {} },
      ] }],
    ]);
    const s = new KubernetesCronJobScheduler("https://k", "batch", "t", transport, allow);
    expect(await s.setPaused("settle", true)).toEqual({ paused: true });
    expect(calls[0].headers?.["content-type"]).toBe("application/merge-patch+json");
    expect(await s.listRuns("settle")).toEqual([{ id: "settle-1", state: "Complete", normalized: "succeeded", startedAt: "2026-12-06T03:00:00.000Z", endedAt: null }]);
  });
  it("maps provider HTTP errors to stable codes", async () => {
    const s = new KubernetesCronJobScheduler("https://k", "batch", "t", script([["GET cronjobs?limit", {}, 403]]).transport);
    await expect(s.listJobs()).rejects.toThrow("kubernetes_access_denied:403");
  });
});

describe("latest run per job, read once with the job list", () => {
  it("Prefect asks only for runs that happened, for these deployments, and keeps the newest", async () => {
    const { transport, calls } = script([
      ["POST /deployments/filter", [{ id: P, name: "ledger", paused: false, schedules: [] }]],
      ["POST /flow_runs/filter", [
        { id: R, deployment_id: P, state_type: "FAILED", state_name: "Failed", start_time: "2026-12-06T02:00:00Z" },
        { id: R.replace("2222", "4444"), deployment_id: P, state_type: "COMPLETED", start_time: "2026-12-06T01:00:00Z" },
      ]],
    ]);
    const [job] = await new PrefectScheduler("https://p/api", "t", transport).listJobs();
    expect(job.lastRun).toMatchObject({ id: R, normalized: "failed" });
    expect(calls[1].body).toMatchObject({ deployments: { id: { any_: [P] } }, flow_runs: { state: { type: { any_: expect.not.arrayContaining(["SCHEDULED"]) } } } });
  });
  it("Dagster matches runs to the job's repository, and a job name in two repositories needs Dagster to say which", async () => {
    const inventory = { data: { repositoriesOrError: { nodes: [
      { name: "repo", location: { name: "loc" }, jobs: [{ name: "ledger", isJob: true, schedules: [] }, { name: "risk", isJob: true, schedules: [] }] },
      { name: "repo2", location: { name: "loc" }, jobs: [{ name: "risk", isJob: true, schedules: [] }] },
    ] } } };
    const runs = { data: { runsOrError: { results: [
      { runId: "r1", jobName: "risk", status: "FAILURE", startTime: 1764986400 },
      { runId: "r2", jobName: "ledger", status: "STARTED", startTime: 1764986300 },
      { runId: "r3", jobName: "risk", repositoryOrigin: { repositoryName: "repo2", repositoryLocationName: "loc" }, status: "SUCCESS", startTime: 1764986200 },
    ] } } };
    let n = 0; const bodies = [inventory, runs];
    const jobs = await new DagsterScheduler("https://d", "t", async () => ({ status: 200, body: bodies[n++] })).listJobs();
    expect(jobs.map((j) => [j.id, j.lastRun?.id ?? null])).toEqual([["loc::repo::ledger", "r2"], ["loc::repo::risk", null], ["loc::repo2::risk", "r3"]]);
  });
  it("Argo reads one workflow list and credits each workflow to its cron workflow or template", async () => {
    const s = new ArgoScheduler("https://a", "batch", "t", script([
      ["GET cron-workflows/batch", { items: [{ metadata: { name: "ledger", namespace: "batch" }, spec: {} }] }],
      ["GET workflow-templates/batch", { items: [{ metadata: { name: "risk", namespace: "batch" } }] }],
      ["GET workflows/batch?", { items: [
        { metadata: { name: "ledger-1", labels: { "workflows.argoproj.io/cron-workflow": "ledger", "workflows.argoproj.io/workflow-template": "risk" } }, status: { phase: "Succeeded", startedAt: "2026-12-06T01:00:00Z" } },
        { metadata: { name: "ledger-2", labels: { "workflows.argoproj.io/cron-workflow": "ledger" } }, status: { phase: "Failed", startedAt: "2026-12-06T02:00:00Z" } },
      ] }],
    ]).transport);
    expect((await s.listJobs()).map((j) => [j.id, j.lastRun?.id ?? null, j.lastRun?.normalized ?? null])).toEqual([["cron:ledger", "ledger-2", "failed"], ["template:risk", null, null]]);
  });
  it("Databricks says nothing ran for a job missing from the newest page, and Kubernetes credits Jobs to their CronJob", async () => {
    const d = new DatabricksScheduler("https://d", "t", script([
      ["GET jobs/list", { jobs: [{ job_id: 12, settings: { name: "ledger" } }, { job_id: 13, settings: { name: "adhoc" } }] }],
      ["GET runs/list", { runs: [{ job_id: 12, run_id: 8, state: { life_cycle_state: "RUNNING" }, start_time: 1764986400000 }] }],
    ]).transport);
    expect((await d.listJobs()).map((j) => [j.id, j.lastRun?.normalized ?? null])).toEqual([["12", "running"], ["13", null]]);
    const k = new KubernetesCronJobScheduler("https://k", "batch", "t", script([
      ["GET cronjobs?limit", { items: [{ metadata: { name: "settle" }, spec: {} }] }],
      ["GET jobs?limit", { items: [
        { metadata: { name: "settle-1", ownerReferences: [{ kind: "CronJob", name: "settle" }] }, status: { startTime: "2026-12-06T03:00:00Z", conditions: [{ type: "Complete", status: "True" }] } },
        { metadata: { name: "settle-2", ownerReferences: [{ kind: "CronJob", name: "settle" }] }, status: { startTime: "2026-12-06T04:00:00Z", conditions: [{ type: "Failed", status: "True" }] } },
      ] }],
    ]).transport);
    expect((await k.listJobs())[0].lastRun).toMatchObject({ id: "settle-2", normalized: "failed" });
  });
  it("keeps the job list and claims no run state when the runs read fails", async () => {
    const s = new KubernetesCronJobScheduler("https://k", "batch", "t", script([
      ["GET cronjobs?limit", { items: [{ metadata: { name: "settle" }, spec: {} }] }],
      ["GET jobs?limit", {}, 403],
    ]).transport);
    const [job] = await s.listJobs();
    expect(job.id).toBe("settle");
    expect("lastRun" in job).toBe(false);
  });
});
