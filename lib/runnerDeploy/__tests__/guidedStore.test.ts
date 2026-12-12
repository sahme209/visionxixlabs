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
    create: async ({ data }: { data: Record<string, unknown> }) => { const row = { id: `cjob${String(++db.seq).padStart(8, "0")}`, createdAt: new Date(), steps: null, logTail: null, cancelRequested: false, decision: null, attempt: 1, claimedAt: null, finishedAt: null, reason: null, failedStep: null, exitCode: null, ...data } as unknown as Row; db.jobs.push(row); return row; },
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


import { cancelRunnerDeploy, claimRunnerDeploy, decideRunnerDeploy, listRunnerDeploys, reportRunnerDeploy, startRunnerDeploy, sweepRunnerDeploys } from "../runnerDeployStore";

const sha = "e".repeat(40);
const pipeline = { image: "node:24-bookworm", timeoutMinutes: 20, env: { V19_DEPLOY: "deploy" }, packages: [] as string[], secrets: [] as string[], steps: [{ name: "Migrate", run: "npm run migrate", timeoutMinutes: 10 }, { name: "Ship", run: "./ship.sh", timeoutMinutes: 10 }] };
const three = [{ id: "s1", name: "web-1" }, { id: "s2", name: "web-2" }, { id: "s3", name: "web-3" }];
const box = (id: string) => ({ id, organizationId: "org", status: "active", ciEnabled: true });
const start = (servers = three, onFailure: string | null = "ask") => startRunnerDeploy({ organizationId: "org", executionId: "exec1", target: { id: "t1", environmentId: "env-prod", servers, window: { kind: "count", size: 1 }, onFailure }, owner: "acme", name: "web", commitSha: sha, pipeline, skippedVariables: [], triggeredByUserId: "u1" });
const statusOf = (serverId: string) => db.jobs.find((row) => row.serverId === serverId)!.status;
const jobOf = (serverId: string) => `dpl_${db.jobs.find((row) => row.serverId === serverId)!.id}`;
async function run(serverId: string, status: "succeeded" | "failed") {
  const claimed = await claimRunnerDeploy(box(serverId));
  expect(claimed).not.toBeNull();
  await reportRunnerDeploy(box(serverId), claimed!.jobId, { steps: [{ status: "succeeded" }, { status }], done: { status, exitCode: status === "failed" ? 1 : 0 } });
}

beforeEach(() => {
  db.jobs = []; db.audits = []; db.seq = 0;
  db.execution = { id: "exec1", organizationId: "org", status: "reserved", repositoryFullName: "acme/web", environmentId: "env-prod", outputs: null, updatedAt: new Date() };
});

describe("guided failure: a failed server pauses and waits for a person", () => {
  it("pauses instead of stopping: nothing else starts, the execution stays open, the pause is audited", async () => {
    await start();
    await run("s1", "failed");
    expect(statusOf("s2")).toBe("held");
    expect(db.execution!.status).not.toBe("completed");
    expect(db.audits.find((a) => a.kind === "runner_deploy.paused")?.summary).toMatch(/“Ship” failed on web-1.*Nothing else starts until someone decides/);
    const [row] = await listRunnerDeploys("org");
    expect(row.status).toBe("needs_decision");
    expect(row.paused?.jobId).toBe(jobOf("s1"));
  });

  it("without the setting, the first failure still stops the rollout as before", async () => {
    await start(three, null);
    await run("s1", "failed");
    expect(statusOf("s2")).toBe("cancelled");
    expect(db.execution).toMatchObject({ status: "completed", conclusion: "failure" });
  });

  it("retry runs the same server again, keeping the earlier attempt, then the rollout carries on", async () => {
    await start();
    await run("s1", "failed");
    const decided = await decideRunnerDeploy("org", jobOf("s1"), "retry", "u2");
    expect(decided).toMatchObject({ ok: true });
    const job = db.jobs.find((row) => row.serverId === "s1")!;
    expect(job).toMatchObject({ status: "queued", attempt: 2, failedStep: null });
    expect((job.attempts as Array<{ attempt: number; failedStep: string }>)[0]).toMatchObject({ attempt: 1, failedStep: "Ship" });
    await run("s1", "succeeded");
    expect(statusOf("s2")).toBe("queued");
    await run("s2", "succeeded"); await run("s3", "succeeded");
    expect(db.execution).toMatchObject({ status: "completed", conclusion: "success" });
    expect(db.audits.some((a) => a.kind === "runner_deploy.retried")).toBe(true);
  });

  it("stops offering retry after three attempts", async () => {
    await start();
    for (let i = 0; i < 2; i++) { await run("s1", "failed"); expect(await decideRunnerDeploy("org", jobOf("s1"), "retry", "u2")).toMatchObject({ ok: true }); }
    await run("s1", "failed");
    expect(await decideRunnerDeploy("org", jobOf("s1"), "retry", "u2")).toMatchObject({ ok: false, error: "attempt_limit" });
  });

  it("go on without a server: the rest deploy, the sentence names the skipped server, it is not a quiet success", async () => {
    await start();
    await run("s1", "succeeded");
    await run("s2", "failed");
    expect(await decideRunnerDeploy("org", jobOf("s2"), "skip", "u2")).toMatchObject({ ok: true });
    expect(statusOf("s3")).toBe("queued");
    await run("s3", "succeeded");
    expect(db.execution).toMatchObject({ status: "completed", conclusion: "success" });
    const done = db.audits.find((a) => a.kind === "release.deploy_completed")!;
    expect(done.summary).toMatch(/Went out on 2 of 3 servers\. Went on without web-2/);
  });

  it("refuses to skip a single server: that would deploy nowhere", async () => {
    await start([three[0]]);
    await run("s1", "failed");
    expect(await decideRunnerDeploy("org", jobOf("s1"), "skip", "u2")).toMatchObject({ ok: false, error: "skip_needs_success" });
  });

  it("stop ends it as a failure and leaves the rest untouched", async () => {
    await start();
    await run("s1", "failed");
    expect(await decideRunnerDeploy("org", jobOf("s1"), "stop", "u2")).toMatchObject({ ok: true });
    expect(statusOf("s2")).toBe("cancelled");
    expect(db.execution).toMatchObject({ status: "completed", conclusion: "failure" });
  });

  it("two answers at once decide once", async () => {
    await start();
    await run("s1", "failed");
    const [a, b] = await Promise.all([decideRunnerDeploy("org", jobOf("s1"), "stop", "u2"), decideRunnerDeploy("org", jobOf("s1"), "retry", "u3")]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
  });

  it("the deploy's Stop button answers a pause as a stop", async () => {
    await start();
    await run("s1", "failed");
    expect(await cancelRunnerDeploy("org", jobOf("s1"), "u2")).toEqual({ ok: true });
    expect(db.execution).toMatchObject({ status: "completed", conclusion: "failure" });
  });

  it("a pause nobody answers in 24 hours ends as a stop", async () => {
    await start();
    await run("s1", "failed");
    await sweepRunnerDeploys(new Date(Date.now() + 25 * 60 * 60_000));
    expect(db.execution).toMatchObject({ status: "completed", conclusion: "failure" });
    expect(db.audits.some((a) => a.kind === "runner_deploy.pause_expired")).toBe(true);
  });
});
