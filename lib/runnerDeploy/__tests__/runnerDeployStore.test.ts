import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  jobFindFirst: vi.fn(), jobFindMany: vi.fn(), jobUpdate: vi.fn(), jobUpdateMany: vi.fn(), jobCount: vi.fn(), jobCreate: vi.fn(),
  execFindFirst: vi.fn(), execUpdateMany: vi.fn(),
  targetFind: vi.fn(), serverFind: vi.fn(), serverFindMany: vi.fn(),
  audit: vi.fn(), announce: vi.fn(), incident: vi.fn(), secrets: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => {
  const prisma = {
    runnerDeployJob: { findFirst: m.jobFindFirst, findMany: m.jobFindMany, update: m.jobUpdate, updateMany: m.jobUpdateMany, count: m.jobCount, create: m.jobCreate },
    deploymentExecution: { findFirst: m.execFindFirst, updateMany: m.execUpdateMany },
    runnerDeployTarget: { findUnique: m.targetFind },
    hostingServer: { findUnique: m.serverFind, findMany: m.serverFindMany },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
  };
  return { prisma };
});
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/releaseops/deploymentOutcomeEvents", () => ({ announceDeploymentOutcome: m.announce }));
vi.mock("@/lib/releaseops/failedDeploymentIncident", () => ({ recordFailedDeploymentIncident: m.incident }));
vi.mock("@/lib/secrets/secretsStore", () => ({ secretsForWorkload: m.secrets }));
vi.mock("@/lib/ci/ciJobs", () => ({ ciGithubHeaders: () => ({}), ciGithubToken: async () => "t" }));
vi.mock("@/lib/hosting/hostingPlatform", () => ({ secretEnvKey: (n: string) => n.toUpperCase().replace(/[^A-Z0-9_]/g, "_") }));

import {
  cancelRunnerDeploy, claimRunnerDeploy, finishRunnerDeploy, readDeployProcessAt, reportRunnerDeploy, runnerTargetFor, startRunnerDeploy, sweepRunnerDeploys, waitingRunnerDeploys,
} from "../runnerDeployStore";

const sha = "d".repeat(40);
const now = new Date("2026-12-09T12:00:00Z");
const server = { id: "srv", organizationId: "org", status: "active", ciEnabled: true };
const pipeline = { image: "node:24-bookworm", timeoutMinutes: 20, env: { V19_DEPLOY: "deploy" }, packages: [] as string[], secrets: ["deploy-key"], steps: [{ name: "Migrate", run: "npm run migrate", timeoutMinutes: 10 }, { name: "Ship", run: "./ship.sh", timeoutMinutes: 10 }] };
const job = { id: "cjob12345678", organizationId: "org", executionId: "exec1", targetId: "t1", serverId: "srv", environmentId: "env-prod", owner: "acme", name: "web", commitSha: sha, pipeline, status: "queued", steps: null, logTail: null, cancelRequested: false, createdAt: new Date(now.getTime() - 60_000), claimedAt: null as Date | null };
const execution = { id: "exec1", organizationId: "org", status: "in_progress", repositoryFullName: "acme/web", environmentId: "env-prod", outputs: null, updatedAt: now };

beforeEach(() => {
  vi.resetAllMocks();
  m.audit.mockResolvedValue(undefined);
  m.announce.mockResolvedValue(undefined);
  m.incident.mockResolvedValue(undefined);
  m.jobUpdate.mockResolvedValue({});
  m.jobUpdateMany.mockResolvedValue({ count: 1 });
  m.execUpdateMany.mockResolvedValue({ count: 1 });
  m.execFindFirst.mockResolvedValue(execution);
  m.secrets.mockResolvedValue({ values: [["deploy-key", "s3cret"]] });
  m.serverFindMany.mockResolvedValue([]);
  // One-server rollouts: the rollout's jobs are the job last read, with the writes made to it since.
  let applied: Record<string, unknown> = {};
  m.jobUpdateMany.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => { applied = { ...applied, ...data }; return { count: 1 }; });
  m.jobFindMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
    if (!where?.executionId) return [];
    const last = await m.jobFindFirst.mock.results.at(-1)?.value;
    return last ? [{ batch: 0, reason: null, failedStep: null, finishedAt: null, exitCode: null, ...last, ...applied }] : [];
  });
});

const auditKinds = () => m.audit.mock.calls.map((c) => (c[1] as { kind: string }).kind);

describe("runnerTargetFor", () => {
  it("returns the target with whether its server takes deploys, only inside the workspace", async () => {
    m.targetFind.mockResolvedValue({ id: "t1", organizationId: "org", serverId: "srv", environmentId: "env-prod", repositoryFullName: "acme/web" });
    m.serverFindMany.mockResolvedValue([{ id: "srv", status: "active", ciEnabled: false, name: "box-1" }]);
    expect(await runnerTargetFor("org", "env-prod", "Acme/Web")).toMatchObject({ id: "t1", serverName: "box-1", serverReady: false, notReady: ["box-1"] });
    expect(m.serverFindMany.mock.calls[0]![0].where).toEqual({ id: { in: ["srv"] }, organizationId: "org" });
    expect(m.targetFind.mock.calls[0]![0].where).toEqual({ environmentId_repositoryFullName: { environmentId: "env-prod", repositoryFullName: "acme/web" } });
    expect(await runnerTargetFor("other", "env-prod", "acme/web")).toBeNull();
    m.serverFindMany.mockResolvedValue([]);
    expect(await runnerTargetFor("org", "env-prod", "acme/web")).toBeNull();
  });
  it("finds no target before the migration, but never hides a real read failure", async () => {
    m.targetFind.mockRejectedValueOnce(Object.assign(new Error("missing table"), { code: "P2021" }));
    expect(await runnerTargetFor("org", "env-prod", "acme/web")).toBeNull();
    m.targetFind.mockRejectedValueOnce(Object.assign(new Error("timeout"), { code: "P1001" }));
    await expect(runnerTargetFor("org", "env-prod", "acme/web")).rejects.toThrow("timeout");
  });
});

describe("readDeployProcessAt", () => {
  it("reads the file at the exact commit and says missing or unreadable plainly", async () => {
    const urls: string[] = [];
    const ok = vi.fn(async (url: string) => { urls.push(url); return new Response(JSON.stringify({ steps: [{ name: "Ship", run: "./ship.sh" }] }), { status: 200 }); }) as unknown as typeof fetch;
    expect(await readDeployProcessAt("t", "acme", "web", sha, ok)).toMatchObject({ ok: true, pipeline: { steps: [{ name: "Ship" }] } });
    expect(urls[0]).toContain(`/contents/.v19/deploy.json?ref=${sha}`);
    expect(await readDeployProcessAt("t", "acme", "web", sha, (async () => new Response("", { status: 404 })) as unknown as typeof fetch)).toEqual({ ok: false, error: "deploy_process_missing" });
    expect(await readDeployProcessAt("t", "acme", "web", sha, (async () => new Response("", { status: 500 })) as unknown as typeof fetch)).toEqual({ ok: false, error: "deploy_process_unreadable" });
    expect(await readDeployProcessAt("t", "acme", "web", sha, (async () => { throw new Error("down"); }) as unknown as typeof fetch)).toEqual({ ok: false, error: "deploy_process_unreadable" });
  });
});

describe("startRunnerDeploy", () => {
  const input = { organizationId: "org", executionId: "exec1", target: { id: "t1", environmentId: "env-prod", servers: [{ id: "srv", name: "box-1" }], window: { kind: "all" as const } }, owner: "acme", name: "web", commitSha: sha, pipeline, skippedVariables: [], triggeredByUserId: "u1" };
  it("moves the reservation to queued and creates the job together", async () => {
    m.jobCreate.mockResolvedValue({ id: "cjob12345678" });
    expect(await startRunnerDeploy(input)).toBe("dpl_cjob12345678");
    expect(m.execUpdateMany.mock.calls[0]![0]).toEqual({ where: { id: "exec1", organizationId: "org", status: "reserved" }, data: { status: "queued", deployMode: "runner" } });
  });
  it("creates nothing when the reservation is gone or storage fails", async () => {
    m.execUpdateMany.mockResolvedValueOnce({ count: 0 });
    expect(await startRunnerDeploy(input)).toBeNull();
    expect(m.jobCreate).not.toHaveBeenCalled();
    m.jobCreate.mockRejectedValueOnce(new Error("db"));
    expect(await startRunnerDeploy(input)).toBeNull();
  });
});

describe("claimRunnerDeploy", () => {
  it("gives the runner the job and its environment's secrets, recorded against the execution", async () => {
    m.jobFindFirst.mockResolvedValue(job);
    const out = await claimRunnerDeploy(server, now);
    expect(out).toMatchObject({ jobId: "dpl_cjob12345678", commitSha: sha, repository: "acme/web", secrets: [["DEPLOY_KEY", "s3cret"]] });
    expect(m.jobFindFirst.mock.calls[0]![0].where).toEqual({ organizationId: "org", serverId: "srv", status: "queued", cancelRequested: false });
    const [org, names, env, consumer] = m.secrets.mock.calls[0]!;
    expect([org, names, env]).toEqual(["org", ["deploy-key"], "env-prod"]);
    expect(consumer).toMatchObject({ kind: "deployment", id: "exec1" });
    expect(m.execUpdateMany.mock.calls[0]![0]).toMatchObject({ where: { id: "exec1", status: "queued" }, data: { status: "in_progress" } });
    expect(auditKinds()).toEqual(["runner_deploy.started"]);
    expect(JSON.stringify(m.audit.mock.calls)).not.toContain("s3cret");
  });
  it("gives nothing to a server not switched on for jobs, or when another runner won", async () => {
    expect(await claimRunnerDeploy({ ...server, ciEnabled: false }, now)).toBeNull();
    expect(m.jobFindFirst).not.toHaveBeenCalled();
    m.jobFindFirst.mockResolvedValue(job);
    m.jobUpdateMany.mockResolvedValue({ count: 0 });
    expect(await claimRunnerDeploy(server, now)).toBeNull();
    expect(m.secrets).not.toHaveBeenCalled();
  });
  it("lets test jobs keep flowing before the migration is applied", async () => {
    const missing = Object.assign(new Error("missing table"), { code: "P2021" });
    m.jobFindFirst.mockRejectedValueOnce(missing);
    m.jobCount.mockRejectedValueOnce(missing);
    expect(await claimRunnerDeploy(server, now)).toBeNull();
    expect(await waitingRunnerDeploys(server)).toBe(0);
    m.jobFindFirst.mockRejectedValueOnce(new Error("db down"));
    await expect(claimRunnerDeploy(server, now)).rejects.toThrow("db down");
  });
  it("counts waiting deploys only for an active server with jobs on", async () => {
    m.jobCount.mockResolvedValue(2);
    expect(await waitingRunnerDeploys(server)).toBe(2);
    expect(await waitingRunnerDeploys({ ...server, status: "pending" })).toBe(0);
  });
});

describe("reportRunnerDeploy", () => {
  const runningJob = { ...job, status: "running", claimedAt: new Date(now.getTime() - 60_000) };
  it("records output variables the steps print and closes the execution on success", async () => {
    m.jobFindFirst.mockResolvedValue(runningJob);
    const out = await reportRunnerDeploy(server, "dpl_cjob12345678", { log: "migrating\n##v19[set-output name=IMAGE_TAG]v42\n", done: { status: "succeeded", exitCode: 0 } }, now);
    expect(out).toEqual({ ok: true, cancel: false });
    const outputsWrite = m.execUpdateMany.mock.calls.find((c) => c[0].data.outputs)![0];
    expect(outputsWrite.data.outputs).toEqual({ IMAGE_TAG: "v42" });
    expect(outputsWrite.where).toMatchObject({ id: "exec1", updatedAt: now });
    const closing = m.execUpdateMany.mock.calls.find((c) => c[0].data.status === "completed")![0];
    expect(closing.data).toMatchObject({ status: "completed", conclusion: "success" });
    expect(auditKinds()).toEqual(["deployment.outputs_recorded", "release.deploy_completed"]);
    expect(m.announce).toHaveBeenCalledWith(execution, "success");
    expect(m.incident).not.toHaveBeenCalled();
  });
  it("leaves out an output shaped like a credential", async () => {
    m.jobFindFirst.mockResolvedValue(runningJob);
    await reportRunnerDeploy(server, "dpl_cjob12345678", { log: "##v19[set-output name=TOKEN]ghp_abcdefghijklmnopqrstuvwxyz0123456789\n" }, now);
    expect(m.execUpdateMany.mock.calls.some((c) => c[0].data.outputs)).toBe(false);
    expect(m.audit.mock.calls[0]![1]).toMatchObject({ kind: "deployment.outputs_recorded", outcome: "blocked" });
    expect(JSON.stringify(m.audit.mock.calls)).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });
  it("opens an incident when a deploy fails, naming the first failed step", async () => {
    m.jobFindFirst.mockResolvedValueOnce(runningJob).mockResolvedValueOnce({ ...runningJob, steps: [{ status: "succeeded" }, { status: "failed" }] });
    await reportRunnerDeploy(server, "dpl_cjob12345678", { done: { status: "failed", exitCode: 2 } }, now);
    expect(m.jobUpdateMany.mock.calls.at(-1)![0].data).toMatchObject({ status: "failed", failedStep: "Ship", exitCode: 2 });
    expect(m.execUpdateMany.mock.calls.at(-1)![0].data).toMatchObject({ status: "completed", conclusion: "failure" });
    expect(m.incident).toHaveBeenCalledTimes(1);
  });
  it("tells the runner to stop a deploy past its time limit", async () => {
    m.jobFindFirst.mockResolvedValue({ ...runningJob, claimedAt: new Date(now.getTime() - 3 * 60 * 60_000) });
    expect(await reportRunnerDeploy(server, "dpl_cjob12345678", { log: "still going\n" }, now)).toEqual({ ok: true, cancel: true });
    expect(m.jobUpdateMany.mock.calls.at(-1)![0].data).toMatchObject({ status: "timed_out", reason: "ran_past_its_time_limit" });
  });
  it("refuses a report for a job this server isn't running", async () => {
    m.jobFindFirst.mockResolvedValue(null);
    expect(await reportRunnerDeploy(server, "dpl_cjob12345678", { log: "x" }, now)).toEqual({ ok: false, error: "job_not_found", status: 404 });
  });
});

describe("finishRunnerDeploy", () => {
  it("closes once: a finished job or completed execution is left alone", async () => {
    m.jobFindFirst.mockResolvedValue({ ...job, status: "succeeded" });
    expect(await finishRunnerDeploy("cjob12345678", "org", { status: "failed", exitCode: null, reason: null }, now)).toBe(false);
    m.jobFindFirst.mockResolvedValue({ ...job, status: "running" });
    m.execFindFirst.mockResolvedValue({ ...execution, status: "completed" });
    expect(await finishRunnerDeploy("cjob12345678", "org", { status: "failed", exitCode: null, reason: null }, now)).toBe(true);
    expect(m.audit).not.toHaveBeenCalled();
  });
});

describe("sweepRunnerDeploys", () => {
  it("never calls a silent deploy a success, and cancels one no runner took", async () => {
    m.jobFindMany.mockResolvedValueOnce([{ id: "a1", organizationId: "org" }]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: "q1", organizationId: "org" }]);
    m.jobFindFirst.mockImplementation(async ({ where }) => ({ ...job, id: where.id, status: where.id === "a1" ? "running" : "queued" }));
    expect(await sweepRunnerDeploys(now)).toEqual({ timedOut: 1, expired: 1 });
    const outcomes = m.jobUpdateMany.mock.calls.map((c) => c[0].data);
    expect(outcomes).toEqual(expect.arrayContaining([expect.objectContaining({ status: "timed_out", reason: "runner_stopped_reporting" }), expect.objectContaining({ status: "cancelled", reason: "no_runner_available" })]));
  });
});

describe("cancelRunnerDeploy", () => {
  it("stops a waiting deploy at once and audits who asked", async () => {
    m.jobFindFirst.mockResolvedValue(job);
    expect(await cancelRunnerDeploy("org", "dpl_cjob12345678", "u1", now)).toEqual({ ok: true });
    expect(m.jobUpdateMany.mock.calls.at(-1)![0].data).toMatchObject({ status: "cancelled", reason: "cancelled_by_person" });
    expect(auditKinds()).toContain("runner_deploy.cancel_requested");
  });
  it("refuses ids that aren't deploys and deploys already finished", async () => {
    expect(await cancelRunnerDeploy("org", "sbx_cjob12345678", "u1")).toEqual({ ok: false, error: "job_not_found" });
    m.jobFindFirst.mockResolvedValue({ ...job, status: "succeeded" });
    expect(await cancelRunnerDeploy("org", "dpl_cjob12345678", "u1")).toEqual({ ok: false, error: "job_finished" });
  });
});
