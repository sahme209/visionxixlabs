import { describe, expect, it, vi } from "vitest";
import type { SchedulerRequest, SchedulerTransport } from "../schedulerHttp";
import { PrefectScheduler } from "../adapters/prefect";
import { DagsterScheduler } from "../adapters/dagster";
import { ArgoScheduler } from "../adapters/argo";
import { ControlMScheduler } from "../adapters/controlm";
import { DatabricksScheduler } from "../adapters/databricks";
import { KubernetesCronJobScheduler } from "../adapters/kubernetes";
import type { SchedulerAdapter } from "../schedulerTypes";

/** Each route matches "METHOD fragment" (fragment in the URL, or in a GraphQL query for Dagster). */
function script(routes: Array<[string, unknown]>) {
  const calls: SchedulerRequest[] = [];
  const transport: SchedulerTransport = vi.fn(async (req) => {
    calls.push(req);
    const text = `${req.url} ${JSON.stringify(req.body ?? "")}`;
    const hit = routes.find(([key]) => { const [m, frag] = key.split(" "); return m === req.method && text.includes(frag); });
    if (!hit) throw new Error(`unexpected ${req.method} ${req.url}`);
    return { status: 200, body: hit[1] };
  });
  return { transport, calls };
}
const allow = async () => {};
const P = "11111111-1111-4111-8111-111111111111";
const R = "22222222-2222-4222-8222-222222222222";
const CRON = "workflows.argoproj.io/cron-workflow";

type Case = {
  name: string; jobId: string; runId: string;
  runs: (state: string) => Array<[string, unknown]>;
  running: string; finished: string;
  write: [string, unknown];
  make: (t: SchedulerTransport, guard?: () => Promise<void>) => SchedulerAdapter;
  check: (req: SchedulerRequest) => void;
};

const cases: Case[] = [
  {
    name: "Prefect", jobId: P, runId: R, running: "RUNNING", finished: "COMPLETED",
    runs: (state) => [["POST /flow_runs/filter", [{ id: R, deployment_id: P, state_type: state }]]],
    write: ["POST /set_state", { status: "ACCEPT" }],
    make: (t, g) => new PrefectScheduler("https://p/api", "t", t, g),
    check: (req) => { expect(req.url).toBe(`https://p/api/flow_runs/${R}/set_state`); expect(req.body).toMatchObject({ state: { type: "CANCELLING" }, force: false }); },
  },
  {
    name: "Databricks", jobId: "12", runId: "77", running: "RUNNING", finished: "TERMINATED",
    runs: (state) => [["GET runs/list", { runs: [{ run_id: 77, job_id: 12, state: { life_cycle_state: state, ...(state === "TERMINATED" ? { result_state: "SUCCESS" } : {}) } }] }]],
    write: ["POST runs/cancel", {}],
    make: (t, g) => new DatabricksScheduler("https://d", "t", t, g),
    check: (req) => { expect(req.url).toBe("https://d/api/2.2/jobs/runs/cancel"); expect(req.body).toEqual({ run_id: 77 }); },
  },
  {
    name: "Control-M", jobId: "s::f::j", runId: "s:00a1", running: "Executing", finished: "Ended OK",
    runs: (state) => [["GET /run/jobs/status", { statuses: [{ ctm: "s", folder: "f", name: "j", jobId: "s:00a1", status: state }] }]],
    write: ["POST /kill", {}],
    make: (t, g) => new ControlMScheduler("https://c/automation-api", "t", t, g),
    check: (req) => expect(req.url).toBe("https://c/automation-api/run/job/s%3A00a1/kill"),
  },
  {
    name: "Dagster", jobId: "loc::repo::etl", runId: "run-1", running: "STARTED", finished: "SUCCESS",
    runs: (state) => [["POST V19Runs", { data: { runsOrError: { results: [{ runId: "run-1", jobName: "etl", repositoryOrigin: { repositoryName: "repo", repositoryLocationName: "loc" }, status: state }] } } }]],
    write: ["POST V19Terminate", { data: { terminateRun: { __typename: "TerminateRunSuccess", run: { runId: "run-1" } } } }],
    make: (t, g) => new DagsterScheduler("https://dg", "t", t, g),
    check: (req) => { expect(JSON.stringify(req.body)).toContain("terminateRun"); expect((req.body as { variables: unknown }).variables).toEqual({ runId: "run-1" }); },
  },
  {
    name: "Argo", jobId: "cron:nightly", runId: "nightly-123", running: "Running", finished: "Succeeded",
    runs: (state) => [["GET labelSelector", { items: [{ metadata: { name: "nightly-123", labels: { [CRON]: "nightly" } }, status: { phase: state } }] }]],
    write: ["PUT /stop", { metadata: { name: "nightly-123", namespace: "batch" } }],
    make: (t, g) => new ArgoScheduler("https://a", "batch", "t", t, g),
    check: (req) => { expect(req.url).toBe("https://a/api/v1/workflows/batch/nightly-123/stop"); expect(req.body).toEqual({ namespace: "batch", name: "nightly-123" }); },
  },
  {
    name: "Kubernetes", jobId: "nightly", runId: "nightly-v19-1", running: "active", finished: "Complete",
    runs: (state) => [["GET jobs?limit", { items: [{ metadata: { name: "nightly-v19-1", ownerReferences: [{ kind: "CronJob", name: "nightly" }] }, status: state === "active" ? { active: 1 } : { conditions: [{ type: "Complete", status: "True" }] } }] }]],
    write: ["PATCH jobs/nightly-v19-1", { metadata: { name: "nightly-v19-1" }, spec: { suspend: true } }],
    make: (t, g) => new KubernetesCronJobScheduler("https://k", "batch", "t", t, g),
    check: (req) => { expect(req.url).toBe("https://k/apis/batch/v1/namespaces/batch/jobs/nightly-v19-1"); expect(req.body).toEqual({ spec: { suspend: true } }); expect(req.headers?.["content-type"]).toBe("application/merge-patch+json"); },
  },
];

describe.each(cases)("$name: stop a run", (c) => {
  it("checks the run is this job's and still going, then asks the scheduler to stop it", async () => {
    const s = script([...c.runs(c.running), c.write]);
    expect(await c.make(s.transport, allow).cancel(c.jobId, c.runId)).toEqual({ runId: c.runId, stopping: true });
    const write = s.calls[s.calls.length - 1];
    expect(write.method).not.toBe("GET");
    c.check(write);
  });
  it("refuses a run that already finished, before the guard and before any write", async () => {
    const guard = vi.fn(allow);
    const s = script(c.runs(c.finished));
    await expect(c.make(s.transport, guard).cancel(c.jobId, c.runId)).rejects.toThrow(/_run_not_running$/);
    expect(guard).not.toHaveBeenCalled();
    expect(s.calls).toHaveLength(1); // the runs read only
  });
  it("refuses a run that isn't one of this job's", async () => {
    const s = script(c.runs(c.running));
    const other = c.name === "Prefect" ? P : c.name === "Databricks" ? "78" : c.name === "Control-M" ? "s:00b2" : `${c.runId}x`;
    await expect(c.make(s.transport, allow).cancel(c.jobId, other)).rejects.toThrow(/_run_not_found$/);
  });
  it("refuses without a guard, after reading but before writing", async () => {
    const s = script([...c.runs(c.running), c.write]);
    await expect(c.make(s.transport).cancel(c.jobId, c.runId)).rejects.toThrow(/_action_authority_unavailable$/);
    expect(s.calls).toHaveLength(1);
  });
});

describe("stop outcomes the scheduler didn't confirm", () => {
  it("Prefect: a rejected state change is refused, anything else unconfirmed is unknown", async () => {
    const runs: [string, unknown] = ["POST /flow_runs/filter", [{ id: R, deployment_id: P, state_type: "RUNNING" }]];
    await expect(new PrefectScheduler("https://p/api", "t", script([runs, ["POST /set_state", { status: "REJECT" }]]).transport, allow).cancel(P, R)).rejects.toThrow("prefect_cancel_refused");
    await expect(new PrefectScheduler("https://p/api", "t", script([runs, ["POST /set_state", { status: "WAIT" }]]).transport, allow).cancel(P, R)).rejects.toThrow("prefect_cancel_outcome_unknown");
  });
  it("Kubernetes: a Job not shown suspended afterwards is unknown", async () => {
    const s = script([...cases[5].runs("active"), ["PATCH jobs/nightly-v19-1", { metadata: { name: "nightly-v19-1" }, spec: {} }]]);
    await expect(cases[5].make(s.transport, allow).cancel("nightly", "nightly-v19-1")).rejects.toThrow("kubernetes_cancel_outcome_unknown");
  });
  it("Dagster: an error answer is refused", async () => {
    const s = script([...cases[3].runs("STARTED"), ["POST V19Terminate", { data: { terminateRun: { __typename: "UnauthorizedError" } } }]]);
    await expect(cases[3].make(s.transport, allow).cancel("loc::repo::etl", "run-1")).rejects.toThrow("dagster_cancel_refused");
  });
  it("rejects run ids that can't be the provider's", async () => {
    const s = script([]);
    await expect(new DatabricksScheduler("https://d", "t", s.transport, allow).cancel("12", "abc")).rejects.toThrow("databricks_selection_invalid");
    await expect(new ArgoScheduler("https://a", "batch", "t", s.transport, allow).cancel("cron:x", "../etc")).rejects.toThrow("argo_selection_invalid");
    expect(s.calls).toHaveLength(0);
  });
});
