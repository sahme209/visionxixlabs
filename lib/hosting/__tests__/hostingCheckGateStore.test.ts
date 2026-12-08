import { beforeEach, describe, expect, it, vi } from "vitest";

const updateMany = vi.fn();
const update = vi.fn();
const findMany = vi.fn();
const audit = vi.fn();
const deploy = vi.fn();
const checks = vi.fn();
const head = vi.fn();
const token = vi.fn();
vi.mock("@/lib/db", () => ({ prisma: { hostingTarget: { updateMany: (a: unknown) => updateMany(a), update: (a: unknown) => update(a), findMany: (a: unknown) => findMany(a) }, environment: { findFirst: async () => ({ name: "Production" }) } } }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: async (_r: unknown, e: unknown) => audit(e) }));
vi.mock("@/lib/hosting/appDeploy", () => ({ governedAppDeploy: (i: unknown) => deploy(i), deployOutcome: async (r: unknown) => r }));
vi.mock("@/lib/connectors/github/githubWriteClient", () => ({ readChecksForRef: (i: unknown) => checks(i), resolveGitReference: (i: unknown) => head(i) }));
vi.mock("@/lib/connectors/github/resolveTenantScopedToken", () => ({ resolveTenantScopedToken: (...a: unknown[]) => token(...a) }));

const SHA = "a".repeat(40);
const NEWER = "b".repeat(40);
const now = new Date("2026-12-08T06:00:00Z");
const target = (over: Record<string, unknown> = {}) => ({
  id: "t1", organizationId: "org", environmentId: "env", appId: "app", autoDeployUserId: "u1", repositoryFullName: "acme/web",
  autoDeployBranch: "main", autoDeployWaitChecks: true, autoDeployPendingSha: SHA, autoDeployPendingSince: new Date(now.getTime() - 60_000), ...over,
});
const digest = (c: Array<{ name: string; status: string; conclusion: string | null }>) => ({ ok: true, data: { checks: c, statuses: [] } });

describe("evaluateWaitingTarget", () => {
  beforeEach(() => {
    vi.resetModules();
    for (const f of [updateMany, update, findMany, audit, deploy, checks, head, token]) f.mockReset();
    token.mockResolvedValue({ ok: true, token: "t" });
    updateMany.mockResolvedValue({ count: 1 });
    head.mockResolvedValue({ ok: true, data: { commitSha: SHA } });
    deploy.mockResolvedValue({ ok: true, executionId: "ex1", approvalRequired: false });
  });

  it("deploys once every check passed and the branch still points at the commit", async () => {
    const { evaluateWaitingTarget } = await import("../hostingCheckGateStore");
    checks.mockResolvedValue(digest([{ name: "Tests", status: "completed", conclusion: "success" }]));
    expect(await evaluateWaitingTarget(target(), now)).toEqual({ targetId: "t1", outcome: "deploying" });
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "t1", autoDeployPendingSha: SHA }, data: expect.objectContaining({ autoDeployPendingSha: null, autoDeployCheckState: "deployed", autoDeployCheckNote: "The one check passed on aaaaaaa; deploy started" }) }));
    expect(deploy).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: `hosting-push:t1:${SHA}`, userId: "u1", input: { environmentId: "env", ref: "main" } }));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ kind: "hosting.auto_deploy_started", summary: `Push to main (${SHA.slice(0, 12)}) passed its checks, started a deploy to Production` }));
  });

  it("does not deploy when another run already claimed the commit", async () => {
    const { evaluateWaitingTarget } = await import("../hostingCheckGateStore");
    checks.mockResolvedValue(digest([{ name: "Tests", status: "completed", conclusion: "success" }]));
    updateMany.mockResolvedValue({ count: 0 });
    expect((await evaluateWaitingTarget(target(), now)).outcome).toBe("stale");
    expect(deploy).not.toHaveBeenCalled();
  });

  it("holds a commit with a failed check and names it", async () => {
    const { evaluateWaitingTarget } = await import("../hostingCheckGateStore");
    checks.mockResolvedValue(digest([{ name: "Tests", status: "completed", conclusion: "failure" }, { name: "Build", status: "queued", conclusion: null }]));
    expect((await evaluateWaitingTarget(target(), now)).outcome).toBe("held");
    expect(deploy).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ autoDeployCheckState: "held", autoDeployCheckNote: "Not deployed: Tests failed on aaaaaaa" }) }));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ kind: "hosting.auto_deploy_held", detailJson: expect.objectContaining({ failedChecks: ["Tests"] }) }));
  });

  it("keeps waiting with a count while checks run", async () => {
    const { evaluateWaitingTarget } = await import("../hostingCheckGateStore");
    checks.mockResolvedValue(digest([{ name: "Tests", status: "completed", conclusion: "success" }, { name: "Build", status: "in_progress", conclusion: null }]));
    expect((await evaluateWaitingTarget(target(), now)).outcome).toBe("waiting");
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ autoDeployCheckNote: "Waiting for checks on aaaaaaa: 1 of 2 done" }) }));
  });

  it("moves on to the branch's newer commit instead of deploying a stale one", async () => {
    const { evaluateWaitingTarget } = await import("../hostingCheckGateStore");
    checks.mockResolvedValue(digest([{ name: "Tests", status: "completed", conclusion: "success" }]));
    head.mockResolvedValue({ ok: true, data: { commitSha: NEWER } });
    expect((await evaluateWaitingTarget(target(), now)).outcome).toBe("moved");
    expect(deploy).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ autoDeployPendingSha: NEWER, autoDeployCheckState: "waiting" }) }));
  });

  it("never deploys when GitHub can't be read, and gives up after the limit", async () => {
    const { evaluateWaitingTarget } = await import("../hostingCheckGateStore");
    checks.mockResolvedValue({ ok: false, error: "502" });
    expect((await evaluateWaitingTarget(target(), now)).outcome).toBe("unreadable");
    const old = target({ autoDeployPendingSince: new Date(now.getTime() - 3 * 3600_000) });
    expect((await evaluateWaitingTarget(old, now)).outcome).toBe("gave_up");
    expect(deploy).not.toHaveBeenCalled();
  });

  it("records a refusal by the environment's rules after the checks passed", async () => {
    const { evaluateWaitingTarget } = await import("../hostingCheckGateStore");
    checks.mockResolvedValue(digest([]));
    deploy.mockResolvedValue({ ok: false, error: "change_freeze", executionId: null, approvalRequired: false });
    const quiet = target({ autoDeployPendingSince: new Date(now.getTime() - 10 * 60_000) });
    expect((await evaluateWaitingTarget(quiet, now)).outcome).toBe("refused");
    expect(updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { autoDeployCheckState: "refused", autoDeployCheckNote: "GitHub reported no checks for aaaaaaa, but the deploy was refused: change_freeze" } }));
  });

  it("drops a waiting commit quietly once waiting was turned off", async () => {
    const { evaluateWaitingTarget } = await import("../hostingCheckGateStore");
    expect((await evaluateWaitingTarget(target({ autoDeployWaitChecks: false }), now)).outcome).toBe("stale");
    expect(checks).not.toHaveBeenCalled();
  });
});

describe("checkEventSha", () => {
  it("reads finished check suites, check runs and non-pending statuses, not V19's own", async () => {
    const { checkEventSha } = await import("../hostingCheckGateStore");
    expect(checkEventSha("check_suite", { action: "completed", check_suite: { head_sha: SHA } })).toBe(SHA);
    expect(checkEventSha("check_run", { action: "completed", check_run: { head_sha: SHA } })).toBe(SHA);
    expect(checkEventSha("check_suite", { action: "requested", check_suite: { head_sha: SHA } })).toBeNull();
    expect(checkEventSha("status", { state: "success", context: "ci/circleci", sha: SHA })).toBe(SHA);
    expect(checkEventSha("status", { state: "pending", context: "ci/circleci", sha: SHA })).toBeNull();
    expect(checkEventSha("status", { state: "success", context: "V19 Hosting / web (production)", sha: SHA })).toBeNull();
    expect(checkEventSha("push", { after: SHA })).toBeNull();
  });
});

describe("sweepWaitingAutoDeploys (round 40)", () => {
  beforeEach(() => {
    vi.resetModules();
    for (const f of [updateMany, update, findMany, audit, deploy, checks, head, token]) f.mockReset();
    token.mockResolvedValue({ ok: true, token: "t" });
    updateMany.mockResolvedValue({ count: 1 });
  });

  it("looks at a few environments at a time, never more than the limit", async () => {
    const { sweepWaitingAutoDeploys, HOSTING_SWEEP_CONCURRENCY } = await import("../hostingCheckGateStore");
    findMany.mockResolvedValue(Array.from({ length: 12 }, (_, i) => target({ id: `t${i}` })));
    let active = 0, peak = 0;
    checks.mockImplementation(async () => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 2)); active--; return digest([{ name: "Tests", status: "in_progress", conclusion: null }]); });
    const runs = await sweepWaitingAutoDeploys(now);
    expect(runs).toHaveLength(12);
    expect(runs.every((r) => r.outcome === "waiting")).toBe(true);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(HOSTING_SWEEP_CONCURRENCY);
  });

  it("leaves the rest for the next run once its time budget is spent", async () => {
    const { sweepWaitingAutoDeploys, HOSTING_SWEEP_BUDGET_MS } = await import("../hostingCheckGateStore");
    findMany.mockResolvedValue(Array.from({ length: 8 }, (_, i) => target({ id: `t${i}` })));
    checks.mockResolvedValue(digest([{ name: "Tests", status: "in_progress", conclusion: null }]));
    let t = 0;
    const clock = () => { t += HOSTING_SWEEP_BUDGET_MS / 4; return t; };
    const runs = await sweepWaitingAutoDeploys(now, 50, clock);
    expect(runs).toHaveLength(8);
    expect(runs.some((r) => r.outcome === "deferred")).toBe(true);
    expect(runs.some((r) => r.outcome === "waiting")).toBe(true);
  });

  it("one environment that throws is counted unreadable and the others still run", async () => {
    const { sweepWaitingAutoDeploys } = await import("../hostingCheckGateStore");
    findMany.mockResolvedValue([target({ id: "bad" }), target({ id: "good" })]);
    updateMany.mockImplementation(async (a: { where: { id: string } }) => { if (a.where.id === "bad") throw new Error("db down"); return { count: 1 }; });
    checks.mockResolvedValue(digest([{ name: "Tests", status: "in_progress", conclusion: null }]));
    const runs = await sweepWaitingAutoDeploys(now);
    expect(runs).toHaveLength(2);
    expect(runs.find((r) => r.targetId === "bad")?.outcome).toBe("unreadable");
    expect(runs.find((r) => r.targetId === "good")?.outcome).toBe("waiting");
  });
});
