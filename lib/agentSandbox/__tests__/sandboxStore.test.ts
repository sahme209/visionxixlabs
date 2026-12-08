import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  repoFind: vi.fn(), serverCount: vi.fn(), runCount: vi.fn(), runFindFirst: vi.fn(), runFindMany: vi.fn(), runCreate: vi.fn(), runUpdate: vi.fn(), runUpdateMany: vi.fn(),
  token: vi.fn(), audit: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { repository: { findFirst: m.repoFind }, hostingServer: { count: m.serverCount }, agentSandboxRun: { count: m.runCount, findFirst: m.runFindFirst, findMany: m.runFindMany, create: m.runCreate, update: m.runUpdate, updateMany: m.runUpdateMany } } }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ resolveTenantScopedToken: m.token }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ appUrl: "https://v19.test" }) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));
vi.mock("@/lib/connectors/github/githubMergeCheckRun", () => ({ recheckGithubCommit: vi.fn() }));

import { cancelSandboxRun, claimSandboxRun, readSandboxRun, reportSandboxRun, requestSandboxRun, sandboxSourceLink, sweepSandboxRuns, waitingSandboxRuns } from "../sandboxStore";

const sha = "c".repeat(40);
const actor = { organizationId: "org", userId: "user" };
const args = { repositoryFullName: "acme/web", branch: "v19/fix", commands: ["npm ci", "npm test"] };
const pipeline = { image: "node:24-bookworm", timeoutMinutes: 15, env: {}, packages: [] as string[], steps: [{ name: "Command 1", run: "npm ci", timeoutMinutes: 15 }] };
const server = { id: "srv", organizationId: "org", status: "active", ciEnabled: true, agentRunsEnabled: true };
const created = new Date("2026-12-07T10:00:00Z");
const run = { id: "cabc12345678", organizationId: "org", requestedByUserId: "user", owner: "acme", name: "web", branch: "v19/fix", commitSha: sha, status: "running", pipeline, serverId: "srv", steps: null, logTail: null, reason: null, exitCode: null, cancelRequested: false, createdAt: created, claimedAt: created, finishedAt: null };

function github(routes: Record<string, () => Response>) {
  const calls: Array<{ url: string; headers: Record<string, string>; method: string }> = [];
  const impl = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string>, method: init?.method ?? "GET" });
    const key = Object.keys(routes).find((k) => url.includes(k));
    return key ? routes[key]!() : new Response("", { status: 404 });
  });
  return { impl: impl as unknown as typeof fetch, calls };
}
const branchRef = () => new Response(JSON.stringify({ ref: "refs/heads/v19/fix", object: { sha } }), { status: 200 });

beforeEach(() => {
  vi.resetAllMocks();
  m.token.mockResolvedValue({ ok: true, token: "t" });
  m.audit.mockResolvedValue(undefined);
  m.repoFind.mockResolvedValue({ id: "r1" });
  m.serverCount.mockResolvedValue(1);
  m.runCount.mockResolvedValue(0);
  m.runUpdate.mockResolvedValue({});
  m.runUpdateMany.mockResolvedValue({ count: 1 });
  m.runCreate.mockImplementation(async ({ data }) => ({ ...run, status: "queued", claimedAt: null, serverId: null, ...data }));
});

describe("requestSandboxRun", () => {
  it("queues the commands at the branch's current commit and records it", async () => {
    const gh = github({ "/git/ref/heads/v19/fix": branchRef });
    const out = await requestSandboxRun(actor, args, gh.impl, created);
    expect(out).toMatchObject({ ok: true, result: { kind: "sandbox_run", status: "queued", finished: false, commitSha: sha, commands: ["Command 1", "Command 2"], image: "node:24-bookworm" } });
    expect(m.runCreate.mock.calls[0]![0].data).toMatchObject({ organizationId: "org", requestedByUserId: "user", owner: "acme", name: "web", branch: "v19/fix", commitSha: sha });
    expect(JSON.stringify(m.runCreate.mock.calls[0]![0].data.pipeline)).not.toContain("secrets");
    expect(m.audit.mock.calls[0]![1]).toMatchObject({ kind: "agent_sandbox.run_requested", actorUserId: "user", subjectKind: "agent_sandbox_run" });
    // It only reads from GitHub: no commit status, no check, nothing written.
    expect(gh.calls.every((c) => c.method === "GET")).toBe(true);
    expect(gh.calls.some((c) => c.url.includes("/statuses/"))).toBe(false);
  });
  it("uses the repository's own test image and packages, without its secrets", async () => {
    const ci = { image: "node:22-bookworm", packages: ["libpq-dev"], secrets: ["DEPLOY_KEY"], steps: [{ name: "Deploy", run: "./deploy.sh" }] };
    const gh = github({ "/git/ref/heads/v19/fix": branchRef, "/contents/.v19/ci.json": () => new Response(JSON.stringify(ci), { status: 200 }) });
    const out = await requestSandboxRun(actor, args, gh.impl, created);
    expect(out.ok).toBe(true);
    const stored = JSON.stringify(m.runCreate.mock.calls[0]![0].data.pipeline);
    expect(stored).toContain("node:22-bookworm");
    expect(stored).toContain("libpq-dev");
    expect(stored).not.toContain("DEPLOY_KEY");
    expect(stored).not.toContain("deploy.sh");
  });
  it("refuses before touching GitHub when the request, repository, server or limits say no", async () => {
    const gh = github({ "/git/ref/heads/v19/fix": branchRef });
    expect(await requestSandboxRun(actor, { ...args, branch: "main" }, gh.impl)).toEqual({ ok: false, error: "not_an_agent_branch" });
    m.repoFind.mockResolvedValueOnce(null);
    expect(await requestSandboxRun(actor, args, gh.impl)).toEqual({ ok: false, error: "repository_not_in_workspace" });
    m.serverCount.mockResolvedValueOnce(0);
    expect((await requestSandboxRun(actor, args, gh.impl) as { error: string }).error).toMatch(/^no_sandbox_server/);
    m.runCount.mockResolvedValueOnce(2).mockResolvedValueOnce(0);
    expect((await requestSandboxRun(actor, args, gh.impl) as { error: string }).error).toMatch(/^too_many_active/);
    m.runCount.mockResolvedValueOnce(0).mockResolvedValueOnce(40);
    expect((await requestSandboxRun(actor, args, gh.impl) as { error: string }).error).toMatch(/^daily_limit_reached/);
    expect(gh.calls).toHaveLength(0);
    expect(m.runCreate).not.toHaveBeenCalled();
  });
  it("only counts servers an admin switched on for Agent runs", async () => {
    await requestSandboxRun(actor, args, github({ "/git/ref/heads/v19/fix": branchRef }).impl);
    expect(m.serverCount.mock.calls[0]![0].where).toEqual({ organizationId: "org", status: "active", ciEnabled: true, agentRunsEnabled: true });
  });
  it("says so when the branch is missing or GitHub does not answer", async () => {
    expect(await requestSandboxRun(actor, args, github({}).impl)).toEqual({ ok: false, error: "branch_not_found" });
    expect(await requestSandboxRun(actor, args, github({ "/git/ref/": () => new Response("{}", { status: 500 }) }).impl)).toEqual({ ok: false, error: "github_api_failed" });
    // A prefix match from GitHub (another branch) is not this branch.
    expect(await requestSandboxRun(actor, args, github({ "/git/ref/": () => new Response(JSON.stringify({ ref: "refs/heads/v19/fix-2", object: { sha } }), { status: 200 }) }).impl)).toEqual({ ok: false, error: "github_api_failed" });
    m.token.mockResolvedValue({ ok: false });
    expect(await requestSandboxRun(actor, args, github({}).impl)).toEqual({ ok: false, error: "github_not_connected" });
    expect(m.runCreate).not.toHaveBeenCalled();
  });
});

describe("readSandboxRun", () => {
  it("returns a finished run at once with the log masked", async () => {
    m.runFindFirst.mockResolvedValue({ ...run, status: "failed", exitCode: 1, finishedAt: created, logTail: "token ghp_abcdefghijklmnopqrstuvwxyz0123456789 failed" });
    const sleep = vi.fn();
    const out = await readSandboxRun(actor, { runId: "sbx_cabc12345678" }, { sleep });
    expect(out).toMatchObject({ ok: true, result: { status: "failed", finished: true, exitCode: 1 } });
    expect(JSON.stringify(out)).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    expect(sleep).not.toHaveBeenCalled();
    expect(m.runFindFirst.mock.calls[0]![0].where).toEqual({ id: "cabc12345678", organizationId: "org" });
  });
  it("waits for a running run, then hands back what there is", async () => {
    let t = created.getTime();
    m.runFindFirst.mockResolvedValue(run);
    const sleep = vi.fn(async (ms: number) => { t += ms; });
    const out = await readSandboxRun(actor, { runId: "sbx_cabc12345678", waitSeconds: 5 }, { sleep, now: () => new Date(t) });
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(out).toMatchObject({ ok: true, result: { status: "running", finished: false } });
  });
  it("refuses bad arguments and runs from another workspace", async () => {
    for (const bad of [null, {}, { runId: "job1" }, { runId: "sbx_cabc12345678", waitSeconds: 600 }, { runId: "sbx_cabc12345678", extra: 1 }]) {
      expect(await readSandboxRun(actor, bad)).toEqual({ ok: false, error: "invalid_sandbox_args" });
    }
    m.runFindFirst.mockResolvedValue(null);
    expect(await readSandboxRun(actor, { runId: "sbx_cabc12345678" })).toEqual({ ok: false, error: "sandbox_run_not_found" });
  });
});

describe("runner side", () => {
  it("hands nothing to a server that is not switched on for Agent runs", async () => {
    for (const off of [{ ...server, agentRunsEnabled: false }, { ...server, ciEnabled: false }, { ...server, status: "revoked" }]) {
      expect(await claimSandboxRun(off)).toBeNull();
      expect(await waitingSandboxRuns(off)).toBe(0);
    }
    expect(m.runFindFirst).not.toHaveBeenCalled();
  });
  it("claims the oldest waiting run in the test-job shape, with no secrets", async () => {
    m.runFindFirst.mockResolvedValue({ id: run.id, owner: "acme", name: "web", commitSha: sha, pipeline });
    const claimed = await claimSandboxRun(server, created);
    expect(claimed).toMatchObject({ jobId: "sbx_cabc12345678", commitSha: sha, repository: "acme/web", secrets: [] });
    expect(m.runUpdateMany.mock.calls[0]![0]).toMatchObject({ where: { id: run.id, status: "queued" }, data: { status: "running", serverId: "srv" } });
  });
  it("fails a stored run that somehow names secrets instead of running it", async () => {
    m.runFindFirst.mockResolvedValueOnce({ id: run.id, owner: "acme", name: "web", commitSha: sha, pipeline: { ...pipeline, secrets: ["DEPLOY_KEY"] } }).mockResolvedValueOnce(run).mockResolvedValue(null);
    expect(await claimSandboxRun(server, created)).toBeNull();
    expect(m.runUpdateMany.mock.calls.at(-1)![0].data).toMatchObject({ status: "failed", reason: "pipeline_invalid" });
  });
  it("loses the race quietly when another server took the run", async () => {
    m.runFindFirst.mockResolvedValueOnce({ id: run.id, owner: "acme", name: "web", commitSha: sha, pipeline }).mockResolvedValue(null);
    m.runUpdateMany.mockResolvedValueOnce({ count: 0 });
    expect(await claimSandboxRun(server, created)).toBeNull();
  });
  it("gives the download link only to the server running that run", async () => {
    m.runFindFirst.mockResolvedValue(run);
    const gh = github({ [`/tarball/${sha}`]: () => new Response(null, { status: 302, headers: { location: "https://codeload.github.com/acme/web/legacy.tar.gz/x?token=1" } }) });
    expect(await sandboxSourceLink(server, "sbx_cabc12345678", gh.impl)).toEqual({ ok: true, url: "https://codeload.github.com/acme/web/legacy.tar.gz/x?token=1" });
    expect(m.runFindFirst.mock.calls[0]![0].where).toEqual({ id: "cabc12345678", organizationId: "org", serverId: "srv", status: "running" });
    m.runFindFirst.mockResolvedValue(null);
    expect(await sandboxSourceLink(server, "sbx_cabc12345678", gh.impl)).toMatchObject({ ok: false, status: 404 });
  });
  it("refuses a download link that does not point at GitHub's code host", async () => {
    m.runFindFirst.mockResolvedValue(run);
    const gh = github({ "/tarball/": () => new Response(null, { status: 302, headers: { location: "https://evil.example/x" } }) });
    expect(await sandboxSourceLink(server, "sbx_cabc12345678", gh.impl)).toMatchObject({ ok: false, error: "source_unavailable" });
  });
  it("records progress, renews the lease and passes on a cancel request", async () => {
    m.runFindFirst.mockResolvedValue({ ...run, cancelRequested: true });
    expect(await reportSandboxRun(server, "sbx_cabc12345678", { log: "installing\n" }, created)).toEqual({ ok: true, cancel: true });
    expect(m.runUpdate.mock.calls[0]![0].data).toMatchObject({ logTail: "installing\n" });
    expect(m.runUpdate.mock.calls[0]![0].data.leaseExpiresAt).toBeInstanceOf(Date);
  });
  it("finishes the run from the runner's last report and audits it, without any commit status", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    m.runFindFirst.mockResolvedValue(run);
    const done = new Date("2026-12-07T10:03:00Z");
    expect(await reportSandboxRun(server, "sbx_cabc12345678", { log: "ok\n", steps: [{ name: "Command 1", status: "succeeded", durationMs: 1000 }], done: { status: "succeeded", exitCode: 0 } }, done)).toEqual({ ok: true, cancel: false });
    expect(m.runUpdateMany.mock.calls.at(-1)![0].data).toMatchObject({ status: "succeeded", exitCode: 0, finishedAt: done, durationMs: 180_000 });
    expect(m.audit.mock.calls.at(-1)![1]).toMatchObject({ kind: "agent_sandbox.run_finished", outcome: "ok" });
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it("ignores a report for a run this server is not running", async () => {
    m.runFindFirst.mockResolvedValue(null);
    expect(await reportSandboxRun(server, "sbx_cabc12345678", { log: "x" })).toMatchObject({ ok: false, status: 404 });
    expect(m.runUpdate).not.toHaveBeenCalled();
  });
});

describe("sweep and cancel", () => {
  it("times out silent runs and cancels runs no server took", async () => {
    m.runFindMany.mockResolvedValueOnce([{ id: "stale1234567", organizationId: "org" }]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: "old123456789", organizationId: "org" }]);
    m.runFindFirst.mockResolvedValueOnce({ ...run, id: "stale1234567" }).mockResolvedValueOnce({ ...run, id: "old123456789", status: "queued" });
    expect(await sweepSandboxRuns(new Date("2026-12-07T11:00:00Z"))).toEqual({ timedOut: 1, expired: 1 });
    expect(m.runUpdateMany.mock.calls.map((c) => [c[0].data.status, c[0].data.reason])).toEqual([["timed_out", "runner_stopped_reporting"], ["cancelled", "no_runner_available"]]);
  });
  it("closes a run still going past the longest time limit even while its runner keeps reporting", async () => {
    const now = new Date("2026-12-07T11:00:00Z");
    m.runFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: "long12345678", organizationId: "org" }]).mockResolvedValueOnce([]);
    m.runFindFirst.mockResolvedValueOnce({ ...run, id: "long12345678" });
    expect(await sweepSandboxRuns(now)).toEqual({ timedOut: 1, expired: 0 });
    expect(m.runFindMany.mock.calls[1]![0].where).toMatchObject({ status: "running", claimedAt: { lt: new Date("2026-12-07T10:25:00Z") } });
    expect(m.runUpdateMany.mock.calls.at(-1)![0].data).toMatchObject({ status: "timed_out", reason: "ran_past_its_time_limit" });
  });
  it("keeps closing the other runs when one fails to close", async () => {
    m.runFindMany.mockResolvedValueOnce([{ id: "bad123456789", organizationId: "org" }, { id: "ok1234567890", organizationId: "org" }]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    m.runFindFirst.mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce({ ...run, id: "ok1234567890" });
    expect(await sweepSandboxRuns(new Date("2026-12-07T11:00:00Z"))).toEqual({ timedOut: 1, expired: 0 });
  });
  it("stops a run whose runner keeps reporting past its own time limit", async () => {
    m.runFindFirst.mockResolvedValue(run);
    const late = new Date(created.getTime() + 36 * 60_000);
    expect(await reportSandboxRun(server, "sbx_cabc12345678", { log: "still going\n" }, late)).toEqual({ ok: true, cancel: true });
    expect(m.runUpdate.mock.calls[0]![0].data.leaseExpiresAt).toBeUndefined();
    expect(m.runUpdateMany.mock.calls.at(-1)![0].data).toMatchObject({ status: "timed_out", reason: "ran_past_its_time_limit" });
  });
  it("cancels a waiting run at once and a running one at the runner's next report", async () => {
    m.runFindFirst.mockResolvedValue({ ...run, status: "queued" });
    expect(await cancelSandboxRun("org", "sbx_cabc12345678", "admin")).toEqual({ ok: true });
    expect(m.runUpdateMany.mock.calls.at(-1)![0].data).toMatchObject({ status: "cancelled", reason: "cancelled_by_person" });
    m.runUpdateMany.mockClear();
    m.runFindFirst.mockResolvedValue(run);
    expect(await cancelSandboxRun("org", "sbx_cabc12345678", "admin")).toEqual({ ok: true });
    expect(m.runUpdateMany.mock.calls).toHaveLength(1);
    expect(m.runUpdateMany.mock.calls[0]![0].data).toEqual({ cancelRequested: true });
  });
  it("refuses unknown and finished runs", async () => {
    expect(await cancelSandboxRun("org", "job1", "admin")).toEqual({ ok: false, error: "job_not_found" });
    m.runFindFirst.mockResolvedValue(null);
    expect(await cancelSandboxRun("org", "sbx_cabc12345678", "admin")).toEqual({ ok: false, error: "job_not_found" });
    m.runFindFirst.mockResolvedValue({ ...run, status: "succeeded" });
    expect(await cancelSandboxRun("org", "sbx_cabc12345678", "admin")).toEqual({ ok: false, error: "job_finished" });
  });
});
