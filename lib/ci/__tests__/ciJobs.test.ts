import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  repoFind: vi.fn(), serverFind: vi.fn(), jobCount: vi.fn(), jobFindFirst: vi.fn(), jobFindMany: vi.fn(), jobCreate: vi.fn(), jobUpdate: vi.fn(), jobUpdateMany: vi.fn(),
  token: vi.fn(), audit: vi.fn(), recheck: vi.fn(), hostedMachine: vi.fn(), heldCharges: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { repository: { findMany: m.repoFind }, hostingServer: { findMany: m.serverFind }, hostedRunnerMachine: { findFirst: m.hostedMachine }, hostedRunCharge: { findMany: m.heldCharges }, ciJob: { count: m.jobCount, findFirst: m.jobFindFirst, findMany: m.jobFindMany, create: m.jobCreate, update: m.jobUpdate, updateMany: m.jobUpdateMany } } }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ resolveTenantScopedToken: m.token }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ appUrl: "https://v19.test" }) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/connectors/github/githubMergeCheckRun", () => ({ recheckGithubCommit: m.recheck }));

import { claimCiJob, enqueueCiForDelivery, reportCiJob, rerunCiJob, sweepCiJobs, waitingCiJobs } from "../ciJobs";

const sha = "c".repeat(40);
const repository = { full_name: "acme/web", name: "web", owner: { login: "acme" }, default_branch: "main" };
const push = { ref: "refs/heads/main", after: sha, repository };
const pipeline = { image: "node:24-bookworm", timeoutMinutes: 40, env: {}, packages: [] as string[], steps: [{ name: "Test", run: "npm test", timeoutMinutes: 40 }] };
const server = { id: "srv", organizationId: "org", status: "active", ciEnabled: true };
const job = { id: "job1", organizationId: "org", owner: "acme", name: "web", commitSha: sha, status: "running", pipeline, logTail: null, cancelRequested: false, createdAt: new Date("2026-12-05T10:00:00Z") };

function github(routes: Record<string, () => Response>) {
  const calls: Array<{ url: string; body?: string }> = [];
  const impl = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body as string | undefined });
    const key = Object.keys(routes).find((k) => url.includes(k));
    return key ? routes[key]!() : new Response("{}", { status: 201 });
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

beforeEach(() => {
  vi.resetAllMocks();
  m.hostedMachine.mockResolvedValue(null);
  m.token.mockResolvedValue({ ok: true, token: "t" });
  m.audit.mockResolvedValue(undefined);
  m.recheck.mockResolvedValue(undefined);
  m.jobUpdate.mockResolvedValue({});
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 201 })));
});

describe("enqueueCiForDelivery", () => {
  it("does nothing without a runner switched on", async () => {
    m.repoFind.mockResolvedValue([{ id: "r1", organizationId: "org" }]);
    m.serverFind.mockResolvedValue([]);
    const gh = github({});
    expect(await enqueueCiForDelivery("push", push, gh.impl)).toBe(0);
    expect(gh.calls).toHaveLength(0);
    expect(m.jobCreate).not.toHaveBeenCalled();
  });
  it("leaves repositories without .v19/ci.json alone", async () => {
    m.repoFind.mockResolvedValue([{ id: "r1", organizationId: "org" }]);
    m.serverFind.mockResolvedValue([{ ciScope: "all" }]);
    const gh = github({ "/contents/.v19/ci.json": () => new Response("", { status: 404 }) });
    expect(await enqueueCiForDelivery("push", push, gh.impl)).toBe(0);
    expect(m.jobCreate).not.toHaveBeenCalled();
  });
  it("queues one job per commit and posts v19/tests pending", async () => {
    m.repoFind.mockResolvedValue([{ id: "r1", organizationId: "org" }]);
    m.serverFind.mockResolvedValue([{ ciScope: "all" }]);
    m.jobFindFirst.mockResolvedValue(null);
    m.jobCreate.mockImplementation(async ({ data }) => ({ id: "job1", ...data }));
    const gh = github({ "/contents/.v19/ci.json": () => new Response(JSON.stringify({ steps: [{ name: "Test", run: "npm test" }] }), { status: 200 }) });
    expect(await enqueueCiForDelivery("push", push, gh.impl)).toBe(1);
    expect(m.jobCreate.mock.calls[0]![0].data).toMatchObject({ organizationId: "org", repositoryId: "r1", commitSha: sha, event: "push", ref: "main" });
    const status = gh.calls.find((c) => c.url.includes(`/statuses/${sha}`));
    expect(JSON.parse(status!.body!)).toMatchObject({ state: "pending", context: "v19/tests", target_url: "https://v19.test/control/runners/job1" });
  });
  it("records an invalid pipeline as a failed job instead of running it", async () => {
    m.repoFind.mockResolvedValue([{ id: "r1", organizationId: "org" }]);
    m.serverFind.mockResolvedValue([{ ciScope: "all" }]);
    m.jobFindFirst.mockResolvedValue(null);
    m.jobCreate.mockImplementation(async ({ data }) => ({ id: "job1", ...data }));
    const gh = github({ "/contents/.v19/ci.json": () => new Response(JSON.stringify({ image: "node:24-alpine", steps: [{ name: "a", run: "b" }] }), { status: 200 }) });
    await enqueueCiForDelivery("push", push, gh.impl);
    expect(m.jobCreate.mock.calls[0]![0].data).toMatchObject({ status: "failed", reason: "pipeline_invalid_image" });
  });
});

describe("a newer commit on a pull request", () => {
  const head = "d".repeat(40);
  const pr = { action: "synchronize", repository, pull_request: { number: 7, state: "open", head: { sha: head, ref: "feature", repo: { full_name: "acme/web" } }, base: { repo: { full_name: "acme/web" } } } };
  const older = { organizationId: "org", owner: "acme", name: "web", prNumber: 7, event: "pull_request" };
  it("cancels the queued job of the older commit and asks the running one to stop", async () => {
    m.repoFind.mockResolvedValue([{ id: "r1", organizationId: "org" }]);
    m.serverFind.mockResolvedValue([{ ciScope: "all" }]);
    m.jobFindFirst.mockResolvedValue(null);
    m.jobCreate.mockImplementation(async ({ data }) => ({ id: "new", ...data }));
    m.jobFindMany.mockResolvedValue([
      { ...older, id: "queuedOld", commitSha: "e".repeat(40), status: "queued" },
      { ...older, id: "runningOld", commitSha: "f".repeat(40), status: "running" },
      { ...older, id: "new", commitSha: head, status: "queued" },
    ]);
    m.jobUpdateMany.mockResolvedValue({ count: 1 });
    const gh = github({ "/contents/.v19/ci.json": () => new Response(JSON.stringify({ steps: [{ name: "Test", run: "npm test" }] }), { status: 200 }) });
    expect(await enqueueCiForDelivery("pull_request", pr, gh.impl)).toBe(1);
    expect(m.jobFindMany.mock.calls[0]![0].where).toMatchObject({ organizationId: "org", repositoryId: "r1", prNumber: 7, event: "pull_request" });
    expect(m.jobUpdateMany).toHaveBeenCalledTimes(2);
    expect(m.jobUpdateMany.mock.calls[0]![0]).toMatchObject({ where: { id: "queuedOld", status: "queued" }, data: { status: "cancelled", reason: "superseded_by_newer_commit" } });
    expect(m.jobUpdateMany.mock.calls[1]![0]).toMatchObject({ where: { id: "runningOld", status: "running" }, data: { cancelRequested: true, reason: "superseded_by_newer_commit" } });
    expect(m.recheck).toHaveBeenCalledWith("org", "github:acme/web", "e".repeat(40));
  });
  it("leaves default-branch jobs alone", async () => {
    m.repoFind.mockResolvedValue([{ id: "r1", organizationId: "org" }]);
    m.serverFind.mockResolvedValue([{ ciScope: "all" }]);
    m.jobFindFirst.mockResolvedValue(null);
    m.jobCreate.mockImplementation(async ({ data }) => ({ id: "job1", ...data }));
    const gh = github({ "/contents/.v19/ci.json": () => new Response(JSON.stringify({ steps: [{ name: "Test", run: "npm test" }] }), { status: 200 }) });
    expect(await enqueueCiForDelivery("push", push, gh.impl)).toBe(1);
    expect(m.jobFindMany).not.toHaveBeenCalled();
    expect(m.jobUpdateMany).not.toHaveBeenCalled();
  });
  it("keeps the superseded reason when the runner reports the stop", async () => {
    m.jobFindFirst.mockResolvedValue({ ...job, reason: "superseded_by_newer_commit", cancelRequested: true });
    m.jobUpdateMany.mockResolvedValue({ count: 1 });
    await reportCiJob(server, "job1", { done: { status: "cancelled", reason: "cancelled" } }, new Date("2026-12-05T10:05:00Z"));
    expect(m.jobUpdateMany.mock.calls[0]![0].data).toMatchObject({ status: "cancelled", reason: "superseded_by_newer_commit" });
  });
});

describe("a runner that tests only the newest commit on main", () => {
  const ok = () => github({ "/contents/.v19/ci.json": () => new Response(JSON.stringify({ steps: [{ name: "Test", run: "npm test" }] }), { status: 200 }) });
  const pr = { action: "synchronize", repository, pull_request: { number: 7, state: "open", head: { sha, ref: "feature", repo: { full_name: "acme/web" } }, base: { repo: { full_name: "acme/web" } } } };
  it("doesn't queue pull requests when no runner would take them", async () => {
    m.repoFind.mockResolvedValue([{ id: "r1", organizationId: "org" }]);
    m.serverFind.mockResolvedValue([{ ciScope: "newest_main" }]);
    const gh = ok();
    expect(await enqueueCiForDelivery("pull_request", pr, gh.impl)).toBe(0);
    expect(gh.calls).toHaveLength(0);
    expect(m.jobCreate).not.toHaveBeenCalled();
  });
  it("still queues pull requests when another runner takes everything", async () => {
    m.repoFind.mockResolvedValue([{ id: "r1", organizationId: "org" }]);
    m.serverFind.mockResolvedValue([{ ciScope: "newest_main" }, { ciScope: "all" }]);
    m.jobFindFirst.mockResolvedValue(null);
    m.jobFindMany.mockResolvedValue([]);
    m.jobCreate.mockImplementation(async ({ data }) => ({ id: "job1", ...data }));
    expect(await enqueueCiForDelivery("pull_request", pr, ok().impl)).toBe(1);
  });
  it("replaces older waiting pushes to the branch, and leaves a running one", async () => {
    m.repoFind.mockResolvedValue([{ id: "r1", organizationId: "org" }]);
    m.serverFind.mockResolvedValue([{ ciScope: "newest_main" }]);
    m.jobFindFirst.mockResolvedValue(null);
    m.jobCreate.mockImplementation(async ({ data }) => ({ id: "job1", ...data }));
    m.jobFindMany.mockResolvedValue([{ ...job, id: "waitingOld", commitSha: "d".repeat(40), status: "queued", event: "push", ref: "main" }]);
    m.jobUpdateMany.mockResolvedValue({ count: 1 });
    expect(await enqueueCiForDelivery("push", push, ok().impl)).toBe(1);
    expect(m.jobFindMany.mock.calls[0]![0].where).toMatchObject({ event: "push", ref: "main", status: "queued" });
    expect(m.jobUpdateMany).toHaveBeenCalledTimes(1);
    expect(m.jobUpdateMany.mock.calls[0]![0]).toMatchObject({ where: { id: "waitingOld", status: "queued" }, data: { status: "cancelled", reason: "superseded_by_newer_commit" } });
  });
  it("claims and counts only default-branch pushes", async () => {
    m.jobFindFirst.mockResolvedValue(null);
    m.jobCount.mockResolvedValue(2);
    const scoped = { ...server, ciScope: "newest_main" };
    await claimCiJob(scoped);
    expect(m.jobFindFirst.mock.calls[0]![0].where).toEqual({ organizationId: "org", status: "queued", cancelRequested: false, event: "push" });
    expect(await waitingCiJobs(scoped)).toBe(2);
    expect(m.jobCount.mock.calls[0]![0].where).toEqual({ organizationId: "org", status: "queued", cancelRequested: false, event: "push" });
    expect(await waitingCiJobs({ ...scoped, ciEnabled: false })).toBe(0);
    await waitingCiJobs(server);
    expect(m.jobCount.mock.calls[1]![0].where).toEqual({ organizationId: "org", status: "queued", cancelRequested: false });
  });
});

describe("claimCiJob", () => {
  it("takes default-branch pushes before pull requests, oldest first", async () => {
    m.jobFindFirst.mockResolvedValue(null);
    await claimCiJob(server);
    expect(m.jobFindFirst.mock.calls[0]![0].orderBy).toEqual([{ event: "desc" }, { createdAt: "asc" }]);
    expect("push" > "pull_request").toBe(true);
  });
  it("refuses a server not switched on for test jobs", async () => {
    expect(await claimCiJob({ ...server, ciEnabled: false })).toBeNull();
    expect(m.jobFindFirst).not.toHaveBeenCalled();
  });
  it("claims atomically and retries when another runner won", async () => {
    m.jobFindFirst.mockResolvedValue({ id: "job1", owner: "acme", name: "web", commitSha: sha, pipeline });
    m.jobUpdateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    const claimed = await claimCiJob(server);
    expect(claimed).toEqual({ jobId: "job1", commitSha: sha, repository: "acme/web", pipeline, secrets: [] });
    expect(m.jobUpdateMany).toHaveBeenCalledTimes(2);
    expect(m.jobUpdateMany.mock.calls[1]![0].where).toEqual({ id: "job1", status: "queued" });
  });
  it("a workspace's own server takes any waiting run", async () => {
    m.hostedMachine.mockResolvedValue(null);
    m.jobFindFirst.mockResolvedValue(null);
    await claimCiJob(server);
    expect(m.jobFindFirst.mock.calls[0]![0].where.id).toBeUndefined();
    expect(m.heldCharges).not.toHaveBeenCalled();
  });
  it("a machine V19 runs takes only runs already paid for from the balance", async () => {
    m.hostedMachine.mockResolvedValue({ id: "hm1" });
    m.heldCharges.mockResolvedValue([{ ciJobId: "job7" }]);
    m.jobFindFirst.mockResolvedValue(null);
    await claimCiJob(server);
    expect(m.heldCharges.mock.calls[0]![0].where).toEqual({ organizationId: "org", status: "held" });
    expect(m.jobFindFirst.mock.calls[0]![0].where.id).toEqual({ in: ["job7"] });
  });
  it("a machine V19 runs takes nothing when no run is paid for", async () => {
    m.hostedMachine.mockResolvedValue({ id: "hm1" });
    m.heldCharges.mockResolvedValue([]);
    m.jobFindFirst.mockResolvedValue(null);
    expect(await claimCiJob(server)).toBeNull();
    expect(m.jobFindFirst.mock.calls[0]![0].where.id).toEqual({ in: [] });
  });
});

describe("reportCiJob", () => {
  it("only accepts reports for jobs this server is running", async () => {
    m.jobFindFirst.mockResolvedValue(null);
    expect(await reportCiJob(server, "job1", { log: "x" })).toEqual({ ok: false, error: "job_not_found", status: 404 });
    expect(m.jobFindFirst.mock.calls[0]![0].where).toMatchObject({ serverId: "srv", organizationId: "org", status: "running" });
  });
  it("extends the lease and passes on a cancel request", async () => {
    m.jobFindFirst.mockResolvedValue({ ...job, cancelRequested: true });
    expect(await reportCiJob(server, "job1", { log: "line\n" })).toEqual({ ok: true, cancel: true });
    expect(m.jobUpdate.mock.calls[0]![0].data).toMatchObject({ logTail: "line\n" });
  });
  it("finishes the job, posts the status and re-checks the merge check", async () => {
    m.jobFindFirst.mockResolvedValue(job);
    m.jobUpdateMany.mockResolvedValue({ count: 1 });
    const now = new Date("2026-12-05T10:08:00Z");
    expect(await reportCiJob(server, "job1", { done: { status: "succeeded", exitCode: 0 } }, now)).toEqual({ ok: true, cancel: false });
    expect(m.jobUpdateMany.mock.calls[0]![0].data).toMatchObject({ status: "succeeded", durationMs: 8 * 60_000 });
    const fetchMock = vi.mocked(globalThis.fetch);
    const body = JSON.parse(String(fetchMock.mock.calls.find((c) => String(c[0]).includes("/statuses/"))![1]!.body));
    expect(body).toMatchObject({ state: "success", context: "v19/tests", description: "Passed on a V19 runner in 8m" });
    expect(m.recheck).toHaveBeenCalledWith("org", "github:acme/web", sha);
  });
});

describe("sweepCiJobs", () => {
  it("times out jobs whose runner went silent and cancels unclaimed old ones", async () => {
    m.jobFindMany.mockResolvedValueOnce([job]).mockResolvedValueOnce([{ ...job, id: "job2", status: "queued" }]);
    m.jobUpdateMany.mockResolvedValue({ count: 1 });
    expect(await sweepCiJobs(new Date("2026-12-05T18:00:00Z"))).toEqual({ timedOut: 1, expired: 1 });
    expect(m.jobUpdateMany.mock.calls[0]![0].data).toMatchObject({ status: "timed_out", reason: "runner_stopped_reporting" });
    expect(m.jobUpdateMany.mock.calls[1]![0].data).toMatchObject({ status: "cancelled", reason: "no_runner_available" });
  });
});

describe("running a finished job again", () => {
  it("puts the same row back in the queue with results cleared, posts pending and audits who asked", async () => {
    m.jobFindFirst.mockResolvedValue({ ...job, status: "failed", reason: null });
    m.serverFind.mockResolvedValue([{ ciScope: "all" }]);
    m.jobUpdateMany.mockResolvedValue({ count: 1 });
    const now = new Date("2026-12-06T12:00:00Z");
    expect(await rerunCiJob("org", "job1", "u1", now)).toEqual({ ok: true });
    const update = m.jobUpdateMany.mock.calls[0]![0];
    expect(update.where).toEqual({ id: "job1", status: "failed", attempt: 1 });
    expect(update.data).toMatchObject({ status: "queued", createdAt: now, claimedAt: null, finishedAt: null, logTail: null, reason: null, cancelRequested: false, attempt: 2 });
    // The failed attempt is kept, with the step that failed, so the rerun doesn't erase why.
    expect(update.data.attempts).toEqual([expect.objectContaining({ attempt: 1, status: "failed", rerunBy: "u1" })]);
    const posted = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.find((c) => String(c[0]).includes("/statuses/"));
    expect(JSON.parse(String(posted![1].body))).toMatchObject({ state: "pending", context: "v19/tests" });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "ci.job_rerun_requested", actorUserId: "u1" }));
    expect(m.recheck).toHaveBeenCalled();
  });

  it("refuses without a runner switched on, and for jobs that shouldn't run again", async () => {
    m.jobFindFirst.mockResolvedValue({ ...job, status: "failed", reason: null });
    m.serverFind.mockResolvedValue([]);
    expect(await rerunCiJob("org", "job1", "u1")).toEqual({ ok: false, error: "no_runner" });
    // A main-only runner never takes a pull request, so it can't run this one again.
    m.jobFindFirst.mockResolvedValue({ ...job, event: "pull_request", status: "failed", reason: null });
    m.serverFind.mockResolvedValue([{ ciScope: "newest_main" }]);
    expect(await rerunCiJob("org", "job1", "u1")).toEqual({ ok: false, error: "no_runner" });
    m.jobFindFirst.mockResolvedValue({ ...job, status: "succeeded", reason: null });
    expect(await rerunCiJob("org", "job1", "u1")).toEqual({ ok: false, error: "job_passed" });
    m.jobFindFirst.mockResolvedValue(null);
    expect(await rerunCiJob("org", "job1", "u1")).toEqual({ ok: false, error: "job_not_found" });
    expect(m.jobUpdateMany).not.toHaveBeenCalled();
  });

  it("keeps at most four earlier attempts and refuses a sixth run on the same commit", async () => {
    const earlier = [1, 2, 3].map((n) => ({ attempt: n, status: "failed", reason: null, exitCode: 1, durationMs: 1000, finishedAt: null, failedStep: "Test", logTail: "x", rerunBy: "u0" }));
    m.jobFindFirst.mockResolvedValue({ ...job, status: "failed", reason: null, attempt: 4, attempts: earlier, steps: [{ name: "Test", status: "failed", durationMs: 5 }], logTail: "boom" });
    m.serverFind.mockResolvedValue([{ ciScope: "all" }]);
    m.jobUpdateMany.mockResolvedValue({ count: 1 });
    expect(await rerunCiJob("org", "job1", "u1")).toEqual({ ok: true });
    const data = m.jobUpdateMany.mock.calls[0]![0].data;
    expect(data.attempt).toBe(5);
    expect(data.attempts.map((a: { attempt: number }) => a.attempt)).toEqual([1, 2, 3, 4]);
    expect(data.attempts[3]).toMatchObject({ failedStep: "Test", logTail: "boom" });
    m.jobUpdateMany.mockClear();
    m.jobFindFirst.mockResolvedValue({ ...job, status: "failed", reason: null, attempt: 5 });
    expect(await rerunCiJob("org", "job1", "u1")).toEqual({ ok: false, error: "attempt_limit" });
    expect(m.jobUpdateMany).not.toHaveBeenCalled();
  });

  it("loses the race quietly when someone else already queued it", async () => {
    m.jobFindFirst.mockResolvedValue({ ...job, status: "timed_out", reason: null });
    m.serverFind.mockResolvedValue([{ ciScope: "all" }]);
    m.jobUpdateMany.mockResolvedValue({ count: 0 });
    expect(await rerunCiJob("org", "job1", "u1")).toEqual({ ok: false, error: "job_not_finished" });
    expect(m.audit).not.toHaveBeenCalled();
  });
});
