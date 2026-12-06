import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ findFirst: vi.fn(), cancel: vi.fn(), rerun: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { ciJob: { findFirst: m.findFirst } } }));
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
