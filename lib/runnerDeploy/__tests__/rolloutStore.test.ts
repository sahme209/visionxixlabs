import { beforeEach, describe, expect, it, vi } from "vitest";

// An in-memory store, so a rollout runs through its batches the way it would against the database.
type Row = Record<string, unknown> & { id: string; status: string };
const db = vi.hoisted(() => ({ jobs: [] as Row[], execution: null as null | Record<string, unknown>, audits: [] as Array<{ kind: string; summary: string; detailJson?: unknown }>, seq: 0 }));
const matches = (row: Row, where: Record<string, unknown> = {}): boolean => Object.entries(where).every(([k, v]) => {
  if (k === "OR") return (v as Record<string, unknown>[]).some((w) => matches(row, w));
  if (v && typeof v === "object" && !(v instanceof Date)) {
    const op = v as { in?: unknown[]; notIn?: unknown[]; lt?: Date };
    if (op.in) return op.in.includes(row[k]);
    if (op.notIn) return !op.notIn.includes(row[k]);
    if (op.lt) return row[k] instanceof Date && (row[k] as Date) < op.lt;
  }
  return row[k] === v;
});
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => {
  const runnerDeployJob = {
    create: async ({ data }: { data: Record<string, unknown> }) => { const row = { id: `cjob${String(++db.seq).padStart(8, "0")}`, createdAt: new Date(), steps: null, logTail: null, cancelRequested: false, claimedAt: null, finishedAt: null, reason: null, failedStep: null, exitCode: null, ...data } as unknown as Row; db.jobs.push(row); return row; },
    findFirst: async ({ where }: { where: Record<string, unknown> }) => db.jobs.find((row) => matches(row, where)) ?? null,
    findMany: async ({ where }: { where: Record<string, unknown> }) => db.jobs.filter((row) => matches(row, where)).map((row) => ({ ...row })),
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => { const hit = db.jobs.filter((row) => matches(row, where)); hit.forEach((row) => Object.assign(row, data)); return { count: hit.length }; },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(db.jobs.find((row) => row.id === where.id)!, data),
    count: async ({ where }: { where: Record<string, unknown> }) => db.jobs.filter((row) => matches(row, where)).length,
  };
  const deploymentExecution = {
    findFirst: async () => db.execution && { ...db.execution },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      if (!db.execution || (where.status && db.execution.status !== where.status)) return { count: 0 };
      Object.assign(db.execution, data); return { count: 1 };
    },
  };
  const names: Record<string, string> = { s1: "web-1", s2: "web-2", s3: "web-3" };
  const prisma = {
    runnerDeployJob, deploymentExecution,
    environment: { findMany: async () => [{ id: "env-prod", name: "Production" }] },
    hostingServer: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id, name: names[id] })) },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
  };
  return { prisma };
});
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: async (_p: unknown, event: { kind: string; summary: string; detailJson?: unknown }) => { db.audits.push(event); } }));
vi.mock("@/lib/releaseops/deploymentOutcomeEvents", () => ({ announceDeploymentOutcome: async () => undefined }));
vi.mock("@/lib/releaseops/failedDeploymentIncident", () => ({ recordFailedDeploymentIncident: async () => undefined }));
vi.mock("@/lib/secrets/secretsStore", () => ({ secretsForWorkload: async () => ({ values: [] }) }));
vi.mock("@/lib/ci/ciJobs", () => ({ ciGithubHeaders: () => ({}), ciGithubToken: async () => "t" }));
vi.mock("@/lib/hosting/hostingPlatform", () => ({ secretEnvKey: (n: string) => n }));

import { cancelRunnerDeploy, claimRunnerDeploy, listRunnerDeploys, reportRunnerDeploy, startRunnerDeploy } from "../runnerDeployStore";

const sha = "e".repeat(40);
const pipeline = { image: "node:24-bookworm", timeoutMinutes: 20, env: { V19_DEPLOY: "deploy" }, packages: [] as string[], secrets: [] as string[], steps: [{ name: "Migrate", run: "npm run migrate", timeoutMinutes: 10 }, { name: "Ship", run: "./ship.sh", timeoutMinutes: 10 }] };
const servers = [{ id: "s1", name: "web-1" }, { id: "s2", name: "web-2" }, { id: "s3", name: "web-3" }];
const box = (id: string) => ({ id, organizationId: "org", status: "active", ciEnabled: true });
const start = (window: { kind: "count"; size: number } | { kind: "all" } = { kind: "count", size: 1 }) => startRunnerDeploy({ organizationId: "org", executionId: "exec1", target: { id: "t1", environmentId: "env-prod", servers, window }, owner: "acme", name: "web", commitSha: sha, pipeline, skippedVariables: [], triggeredByUserId: "u1" });
const statusOf = (serverId: string) => db.jobs.find((row) => row.serverId === serverId)!.status;

beforeEach(() => {
  db.jobs = []; db.audits = []; db.seq = 0;
  db.execution = { id: "exec1", organizationId: "org", status: "reserved", repositoryFullName: "acme/web", environmentId: "env-prod", outputs: null, updatedAt: new Date() };
});

describe("a rollout across three servers, one at a time", () => {
  it("queues only the first server; each server knows which it is and its batch", async () => {
    expect(await start()).toMatch(/^dpl_/);
    expect(db.jobs.map((row) => [row.serverId, row.batch, row.status])).toEqual([["s1", 0, "queued"], ["s2", 1, "held"], ["s3", 2, "held"]]);
    expect((db.jobs[1].pipeline as { env: Record<string, string> }).env).toMatchObject({ V19_SERVER: "web-2", V19_SERVERS: "3", V19_BATCH: "2/3" });
    expect(await claimRunnerDeploy(box("s2"))).toBeNull();
  });

  it("goes server by server and closes the execution once, as a success", async () => {
    await start();
    for (const id of ["s1", "s2", "s3"]) {
      const claimed = await claimRunnerDeploy(box(id));
      expect(claimed?.pipeline.env.V19_SERVER).toBe(servers.find((s) => s.id === id)!.name);
      expect(db.execution!.status).not.toBe("completed");
      await reportRunnerDeploy(box(id), claimed!.jobId, { done: { status: "succeeded", exitCode: 0 } });
    }
    expect(db.execution).toMatchObject({ status: "completed", conclusion: "success" });
    const completed = db.audits.filter((a) => a.kind === "release.deploy_completed");
    expect(completed).toHaveLength(1);
    expect(completed[0].summary).toBe("Went out on all 3 servers, in 3 batches.");
    expect(db.audits.filter((a) => a.kind === "runner_deploy.batch_started")).toHaveLength(2);
  });

  it("stops at the failing server and never touches the ones after it", async () => {
    await start();
    const first = await claimRunnerDeploy(box("s1"));
    await reportRunnerDeploy(box("s1"), first!.jobId, { done: { status: "succeeded", exitCode: 0 } });
    const second = await claimRunnerDeploy(box("s2"));
    await reportRunnerDeploy(box("s2"), second!.jobId, { steps: [{ status: "failed" }], done: { status: "failed", exitCode: 1 } });
    expect(statusOf("s3")).toBe("cancelled");
    expect(db.jobs.find((row) => row.serverId === "s3")!.reason).toBe("rollout_stopped");
    expect(await claimRunnerDeploy(box("s3"))).toBeNull();
    expect(db.execution).toMatchObject({ status: "completed", conclusion: "failure" });
    expect(db.audits.find((a) => a.kind === "release.deploy_completed")!.summary).toBe("Stopped after 1 of 3 servers: “Migrate” failed on web-2. Not touched: web-3.");

    const [row] = await listRunnerDeploys("org");
    expect(row).toMatchObject({ id: second!.jobId, status: "failed", failedStep: "Migrate" });
    expect(row.servers!.map((s) => [s.serverName, s.status])).toEqual([["web-1", "succeeded"], ["web-2", "failed"], ["web-3", "cancelled"]]);
  });

  it("all at once: every server claims at once and one failure fails the deploy after the others finish", async () => {
    await start({ kind: "all" });
    expect(db.jobs.every((row) => row.status === "queued")).toBe(true);
    const claims = await Promise.all(["s1", "s2", "s3"].map((id) => claimRunnerDeploy(box(id))));
    await reportRunnerDeploy(box("s1"), claims[0]!.jobId, { done: { status: "failed", exitCode: 1 } });
    expect(db.execution!.status).not.toBe("completed");
    await reportRunnerDeploy(box("s2"), claims[1]!.jobId, { done: { status: "succeeded", exitCode: 0 } });
    await reportRunnerDeploy(box("s3"), claims[2]!.jobId, { done: { status: "succeeded", exitCode: 0 } });
    expect(db.execution).toMatchObject({ status: "completed", conclusion: "failure" });
  });

  it("a person's stop between batches leaves the rest untouched and closes as cancelled", async () => {
    await start();
    const first = await claimRunnerDeploy(box("s1"));
    expect(await cancelRunnerDeploy("org", first!.jobId, "u1")).toEqual({ ok: true });
    expect(statusOf("s2")).toBe("cancelled");
    expect(statusOf("s3")).toBe("cancelled");
    expect(db.execution!.status).not.toBe("completed");
    expect((await reportRunnerDeploy(box("s1"), first!.jobId, { log: "still" })).ok && (await reportRunnerDeploy(box("s1"), first!.jobId, { log: "x" }))).toMatchObject({ cancel: true });
    await reportRunnerDeploy(box("s1"), first!.jobId, { done: { status: "cancelled", exitCode: null } });
    expect(db.execution).toMatchObject({ status: "completed", conclusion: "cancelled" });
    expect(db.audits.find((a) => a.kind === "release.deploy_completed")!.summary).toContain("Not touched: web-2 and web-3.");
  });
});
