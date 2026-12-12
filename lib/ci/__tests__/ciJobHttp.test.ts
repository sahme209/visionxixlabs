import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ findFirst: vi.fn(), findMany: vi.fn(), groupBy: vi.fn(), cancel: vi.fn(), rerun: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { ciJob: { findFirst: m.findFirst, findMany: m.findMany, groupBy: m.groupBy } } }));
vi.mock("../ciJobs", () => ({ cancelCiJob: m.cancel, rerunCiJob: m.rerun }));

import { cancelTestJob, readCommitTestJob, readTestJob } from "../ciJobHttp";

const sha = "a".repeat(40);
const row = { id: "job1", owner: "acme", name: "web", commitSha: sha, status: "failed", pipeline: { steps: [{ name: "Install", run: "npm ci" }, { name: "Test", run: "npm test" }] }, steps: [{ name: "Install", status: "succeeded", durationMs: 1000 }], logTail: "boom" };

beforeEach(() => { vi.clearAllMocks(); });

it("reads one commit's job in the workspace, with step names instead of the raw pipeline", async () => {
  m.findFirst.mockResolvedValue(row);
  const out = await readCommitTestJob("org", "acme/web", sha);
  expect(out.status).toBe(200);
  expect(out.body).toEqual({ ok: true, data: expect.objectContaining({ id: "job1", pipelineSteps: ["Install", "Test"], logTail: "boom" }) });
  expect((out.body.data as Record<string, unknown>).pipeline).toBeUndefined();
  expect(m.findFirst.mock.calls[0]![0].where).toMatchObject({ organizationId: "org", commitSha: { startsWith: sha } });
});

it("answers null when V19 Runner hasn't tested the commit", async () => {
  m.findFirst.mockResolvedValue(null);
  expect((await readCommitTestJob("org", "acme/web", sha)).body).toEqual({ ok: true, data: null });
});

it("refuses a malformed repository or commit before reading", async () => {
  for (const [repo, commit] of [["acme", sha], ["acme/web/x", sha], ["acme/web", "not-a-sha"], ["acme/web", null], [null, sha]] as const) {
    expect((await readCommitTestJob("org", repo, commit)).status).toBe(400);
  }
  expect(m.findFirst).not.toHaveBeenCalled();
});

it("reads a job by id, 404 when it isn't in the workspace, 503 when the store fails", async () => {
  m.findFirst.mockResolvedValueOnce(row).mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("db"));
  expect((await readTestJob("org", "job1")).status).toBe(200);
  expect((await readTestJob("org", "job1")).body).toEqual({ ok: false, error: "job_not_found" });
  expect((await readTestJob("org", "job1")).body).toEqual({ ok: false, error: "ci_unavailable" });
  expect((await readTestJob("org", "../x")).status).toBe(400);
});

it("lets only roles that may apply changes stop tests", async () => {
  m.cancel.mockResolvedValue({ ok: true });
  expect((await cancelTestJob("org", "job1", { userId: "u", role: "read_only" })).body).toEqual({ ok: false, error: "forbidden_role" });
  expect((await cancelTestJob("org", "job1", { userId: "u", role: undefined })).status).toBe(403);
  expect(m.cancel).not.toHaveBeenCalled();
  expect((await cancelTestJob("org", "job1", { userId: "u", role: "operator" })).body).toEqual({ ok: true, data: {} });
  expect(m.cancel).toHaveBeenCalledWith("org", "job1", "u");
  m.cancel.mockResolvedValue({ ok: false, error: "job_finished" });
  expect((await cancelTestJob("org", "job1", { userId: "u", role: "owner" })).status).toBe(409);
});

it("finds just the job id for linking a v19/tests check, and stays quiet on bad input or a failed read", async () => {
  const { commitTestJobId } = await import("../ciJobHttp");
  m.findFirst.mockResolvedValueOnce({ id: "job1" }).mockRejectedValueOnce(new Error("db"));
  expect(await commitTestJobId("org", "acme/web", sha)).toBe("job1");
  expect(m.findFirst.mock.calls[0]![0].select).toEqual({ id: true });
  expect(await commitTestJobId("org", "acme/web", sha)).toBeNull();
  expect(await commitTestJobId("org", "acme", sha)).toBeNull();
});

it("lets only roles that may apply changes run tests again", async () => {
  const { rerunTestJob } = await import("../ciJobHttp");
  m.rerun.mockResolvedValue({ ok: true });
  expect((await rerunTestJob("org", "job1", { userId: "u", role: "read_only" })).status).toBe(403);
  expect(m.rerun).not.toHaveBeenCalled();
  expect((await rerunTestJob("org", "job1", { userId: "u", role: "operator" })).body).toEqual({ ok: true, data: {} });
  m.rerun.mockResolvedValue({ ok: false, error: "no_runner" });
  expect((await rerunTestJob("org", "job1", { userId: "u", role: "owner" })).body).toEqual({ ok: false, error: "no_runner" });
});

describe("step history", () => {
  const failedRow = { ...row, attempt: 1, attempts: null, steps: [{ name: "Install", status: "succeeded", durationMs: 1000 }, { name: "Test", status: "failed", durationMs: 2000 }] };
  const flakyPass = (commit: string) => ({ owner: "acme", name: "web", commitSha: commit, status: "succeeded", attempt: 2, finishedAt: new Date("2026-12-07T10:00:00Z"), attempts: [{ attempt: 1, status: "failed", reason: null, exitCode: 1, durationMs: 10, finishedAt: null, failedStep: "Test", logTail: null, rerunBy: "u" }] });

  it("says when the failed step has flaked in this repository, reading only that repository's last 30 days", async () => {
    m.findFirst.mockResolvedValue(failedRow);
    m.groupBy.mockResolvedValue([{ owner: "acme", name: "web", _count: { _all: 12 } }]);
    m.findMany.mockResolvedValue([flakyPass("b".repeat(40)), flakyPass("c".repeat(40))]);
    const data = (await readTestJob("org", "job1")).body.data as Record<string, unknown>;
    expect(data.stepHistory).toEqual({ step: "Test", flakes: 2, windowDays: 30, line: expect.stringContaining("“Test” has flaked twice in this repository") });
    const where = m.findMany.mock.calls[0]![0].where;
    expect(where).toMatchObject({ organizationId: "org", status: "succeeded", attempt: { gt: 1 }, owner: { equals: "acme" }, name: { equals: "web" } });
    expect(where.finishedAt.gte).toBeInstanceOf(Date);
  });

  it("leaves the history out when it can't be read, without failing the job read", async () => {
    m.findFirst.mockResolvedValue(failedRow);
    m.groupBy.mockRejectedValue(new Error("db"));
    m.findMany.mockResolvedValue([]);
    const out = await readTestJob("org", "job1");
    expect(out.status).toBe(200);
    expect((out.body.data as Record<string, unknown>).stepHistory).toBeNull();
  });

  it("doesn't read flaky history for a plain pass", async () => {
    m.findFirst.mockResolvedValue({ ...failedRow, status: "succeeded", steps: [] });
    m.findMany.mockResolvedValue([]);
    expect(((await readTestJob("org", "job1")).body.data as Record<string, unknown>).stepHistory).toBeNull();
    expect(m.groupBy).not.toHaveBeenCalled();
  });
});

describe("steps slower than usual", () => {
  const passed = (commit: string, ms: number) => ({ owner: "acme", name: "web", commitSha: commit.repeat(40), finishedAt: new Date("2026-12-07T10:00:00Z"), steps: [{ name: "Test", status: "succeeded", durationMs: ms }] });
  const mine = { ...row, status: "succeeded", attempt: 1, attempts: null, steps: [{ name: "Test", status: "succeeded", durationMs: 300_000 }] };

  it("names a step that took clearly longer than usual in the repository, from its passed runs only", async () => {
    m.findFirst.mockResolvedValue(mine);
    m.findMany.mockResolvedValue(["b", "c", "d", "e", "f", "0"].map((c) => passed(c, 170_000)));
    const data = (await readTestJob("org", "job1")).body.data as Record<string, unknown>;
    expect(data.slowSteps).toEqual([expect.objectContaining({ step: "Test", durationMs: 300_000, usualMs: 170_000, line: expect.stringContaining("It usually takes 2m 50s in this repository") })]);
    expect(m.findMany.mock.calls[0]![0].where).toMatchObject({ organizationId: "org", status: "succeeded", owner: { equals: "acme" }, name: { equals: "web" } });
  });

  it("is null, not an empty list, when step times can't be read or the job is still running", async () => {
    m.findFirst.mockResolvedValue(mine);
    m.findMany.mockRejectedValue(new Error("db"));
    const out = await readTestJob("org", "job1");
    expect(out.status).toBe(200);
    expect((out.body.data as Record<string, unknown>).slowSteps).toBeNull();
    m.findMany.mockClear();
    m.findFirst.mockResolvedValue({ ...mine, status: "running" });
    expect(((await readTestJob("org", "job1")).body.data as Record<string, unknown>).slowSteps).toBeNull();
    expect(m.findMany).not.toHaveBeenCalled();
  });
});

describe("failing tests named from the log", () => {
  it("names the failing tests of a failed job", async () => {
    m.findFirst.mockResolvedValue({ ...row, status: "failed", attempt: 1, attempts: null, steps: [{ name: "Test", status: "failed", durationMs: 9000 }], logTail: " FAIL  src/cart.test.ts > adds tax\nAssertionError" });
    m.findMany.mockResolvedValue([]);
    const data = (await readTestJob("org", "job1")).body.data as Record<string, unknown>;
    expect(data.failedTests).toMatchObject({ attempt: null, more: 0, tests: [{ name: "adds tax", file: "src/cart.test.ts" }], summary: "The log names 1 failing test." });
  });

  it("is null when the log names none, and for a plain pass", async () => {
    m.findMany.mockResolvedValue([]);
    m.findFirst.mockResolvedValue({ ...row, status: "failed", attempt: 1, attempts: null, steps: [], logTail: "exit code 1" });
    expect(((await readTestJob("org", "job1")).body.data as Record<string, unknown>).failedTests).toBeNull();
    m.findFirst.mockResolvedValue({ ...row, status: "succeeded", attempt: 1, attempts: null, steps: [], logTail: " FAIL  src/cart.test.ts > adds tax" });
    expect(((await readTestJob("org", "job1")).body.data as Record<string, unknown>).failedTests).toBeNull();
  });
});
