import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = {
  app: vi.fn(), targets: vi.fn(), envs: vi.fn(), servers: vi.fn(), liveFirst: vi.fn(), rollouts: vi.fn(), users: vi.fn(), executions: vi.fn(),
  runtime: vi.fn(), runtimeNewest: vi.fn(), requests: vi.fn(), requestsNewest: vi.fn(), chunks: vi.fn(), secrets: vi.fn(), save: vi.fn(), audit: vi.fn(),
};
vi.mock("@/lib/db", () => ({
  prisma: {
    hostingApp: { findFirst: (a: unknown) => db.app(a), findMany: async () => [{ id: "app1", name: "Web", slug: "web", repositoryFullName: "acme/web" }], updateMany: (a: unknown) => db.save(a) },
    hostingTarget: { findMany: (a: unknown) => db.targets(a) },
    environment: { findMany: (a: unknown) => db.envs(a) },
    hostingServer: { findMany: (a: unknown) => db.servers(a) },
    hostingRollout: { findFirst: (a: unknown) => db.liveFirst(a), findMany: (a: unknown) => db.rollouts(a) },
    user: { findMany: (a: unknown) => db.users(a) },
    deploymentExecution: { findMany: (a: unknown) => db.executions(a) },
    hostingRuntimeLog: { findMany: (a: unknown) => db.runtime(a), findFirst: (a: unknown) => db.runtimeNewest(a) },
    hostingRequestSample: { findMany: (a: unknown) => db.requests(a), findFirst: (a: unknown) => db.requestsNewest(a) },
    hostingLogChunk: { findMany: (a: unknown) => db.chunks(a) },
    releaseSecret: { findMany: (a: unknown) => db.secrets(a) },
    hostingSharedVariable: { findMany: async () => [] },
  },
}));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: async (_r: unknown, e: unknown) => { db.audit(e); return true; } }));
vi.mock("@/lib/releaseops/deploymentConfigSnapshot", () => ({
  resolveDeploymentVariables: async (_r: unknown, q: { environmentId: string }) => q.environmentId === "env-prod" ? [{ key: "API_URL", value: "https://api.acme.test" }] : [{ key: "API_URL", value: "http://localhost:4000" }, { key: "DEBUG", value: "1" }],
}));
vi.mock("@/lib/hosting/hostingCommitInfoStore", () => ({ commitInfoFor: async () => new Map([["acme/web@" + "b".repeat(40), { title: "Faster cart", author: "dana" }]]) }));
vi.mock("@/lib/hosting/hostingReleaseHealthStore", () => ({
  appReleaseHealth: async () => ({ r2: { verdict: "worse", pill: "2 new errors", sentence: "More errors than before.", errorRate: 3, previousErrorRate: 1, serverErrorShare: null, previousServerErrorShare: null, newIssues: 2, previous: { id: "r1", commitSha: "a".repeat(40) } } }),
}));
vi.mock("@/lib/hosting/hostingReleaseChangesStore", () => ({
  releaseChanges: async () => ({ verdict: "forward", sentence: "1 commit since aaaaaaa.", against: { id: "r1", commitSha: "a".repeat(40), createdAt: "x" }, added: [], addedCount: 1, removed: [], removedCount: 0, files: null, compareUrl: "https://github.com/acme/web/compare/a...b", reason: null, fromSha: "a", toSha: "b" }),
}));
vi.mock("@/lib/hosting/hostingRequestLogStore", () => ({
  appSlots: async (_o: string, _a: string, env: string) => ({
    environments: [], slotEnv: new Map([["web-prod", "Production"], ["web-pr-3", "Preview"]]), slotEnvId: new Map(),
    slots: env === "all" ? ["web-prod", "web-pr-3"] : env === "previews" ? ["web-pr-3"] : env === "env-prod" ? ["web-prod"] : [],
  }),
}));

const at = (m: number) => new Date(Date.UTC(2026, 11, 8, 10, m));
const release = (id: string, sha: string, extra: Record<string, unknown> = {}) => ({
  id, targetId: "t1", environmentId: "env-prod", repositoryFullName: "acme/web", commitSha: sha.repeat(40), branch: "main", status: "healthy", reason: null,
  canaryState: null, canarySteps: [], canaryStep: 0, triggeredByUserId: null, executionId: null, createdAt: at(0), finishedAt: at(1), logTail: null, port: 3000, healthPath: "/", buildMode: "dockerfile", ...extra,
});

describe("hosting API store", () => {
  beforeEach(() => {
    for (const f of Object.values(db)) f.mockReset();
    db.app.mockResolvedValue({ id: "app1", name: "Web", slug: "web" });
    db.targets.mockResolvedValue([{ id: "t1", environmentId: "env-prod", slot: "web-prod", serverId: "s1", domains: ["shop.acme.test"] }]);
    db.envs.mockResolvedValue([{ id: "env-prod", name: "Production", slug: "production", tier: "prod" }]);
    db.servers.mockResolvedValue([{ id: "s1", facts: { publicIp: "203.0.113.7" } }]);
    db.liveFirst.mockResolvedValue({ id: "r1", commitSha: "a".repeat(40), finishedAt: at(1) });
    db.users.mockResolvedValue([{ id: "u1", name: "dana@acme.test" }, { id: "u2", name: "Sam" }]);
    db.executions.mockResolvedValue([{ id: "e1", rollbackOfExecutionId: "e0" }]);
    db.chunks.mockResolvedValue([]);
  });

  it("lists apps with their address and what is live, and never server details beyond it", async () => {
    const { listHostingApps } = await import("../hostingApiStore");
    const [app] = await listHostingApps("org");
    expect(app).toMatchObject({ slug: "web", repository: "acme/web" });
    expect(app!.environments[0]).toMatchObject({ slug: "production", domains: ["shop.acme.test"], live: { releaseId: "r1", commitSha: "a".repeat(40) } });
    expect(app!.environments[0]!.url).toMatch(/^https:\/\/.+/);
    // "Live" never means a release mid gradual rollout.
    expect((db.liveFirst.mock.calls[0]![0] as { where: Record<string, unknown> }).where).toMatchObject({ status: "healthy", OR: [{ canaryState: null }, { canaryState: { not: "running" } }] });
  });

  it("lists releases with state, title, health and names only", async () => {
    const { listHostingReleases } = await import("../hostingApiStore");
    db.rollouts.mockResolvedValue([
      release("r2", "b", { triggeredByUserId: "u1", canaryState: "running", canarySteps: [10, 50], canaryStep: 0 }),
      release("r1", "a", { triggeredByUserId: "u2", executionId: "e1" }),
    ]);
    const out = await listHostingReleases("org", "web", { environment: "Production" });
    if (!out.ok) throw new Error(out.error);
    expect((db.rollouts.mock.calls[0]![0] as { where: Record<string, unknown> }).where).toMatchObject({ environmentId: "env-prod", kind: "release", appId: "app1" });
    expect(out.releases[0]).toMatchObject({ id: "r2", state: "rolling_out", canaryPercent: 10, commitTitle: "Faster cart", startedBy: null, health: { pill: "2 new errors" } });
    expect(out.releases[1]).toMatchObject({ id: "r1", state: "live", startedBy: "Sam", rollback: true, health: null });
    expect(JSON.stringify(out)).not.toContain("@acme.test");
    expect(await listHostingReleases("org", "web", { environment: "staging" })).toEqual({ ok: false, error: "environment_not_found" });
    db.app.mockResolvedValue(null);
    expect(await listHostingReleases("org", "nope", { environment: null })).toEqual({ ok: false, error: "app_not_found" });
  });

  it("inspects a release with health, what changed and why it failed", async () => {
    const { getHostingRelease } = await import("../hostingApiStore");
    db.rollouts.mockResolvedValue([release("r2", "b", { status: "healthy" })]);
    db.liveFirst.mockResolvedValue({ id: "r2", commitSha: "b".repeat(40), finishedAt: at(2) });
    const ok = await getHostingRelease("org", "web", "r2");
    if (!ok.ok) throw new Error(ok.error);
    expect(ok.release).toMatchObject({ state: "live", health: { newIssues: 2 }, changes: { verdict: "forward", compareUrl: expect.stringContaining("github.com") }, failure: null });
    expect(ok.release.url).toMatch(/^https:/);

    db.rollouts.mockResolvedValue([release("r3", "c", { status: "failed", reason: "build failed: exit code 1", logTail: "npm ERR! Missing script: \"build\"" })]);
    const failed = await getHostingRelease("org", "web", "r3");
    if (!failed.ok) throw new Error(failed.error);
    expect(failed.release.state).toBe("failed");
    expect(failed.release.url).toBeNull();
    expect(failed.release.failure?.title).toBeTruthy();
    db.rollouts.mockResolvedValue([]);
    expect(await getHostingRelease("org", "web", "zzz")).toEqual({ ok: false, error: "release_not_found" });
  });

  it("reads the newest lines oldest first, then follows by line number", async () => {
    const { readHostingLogs } = await import("../hostingApiStore");
    const { parseLogQuery } = await import("../hostingApi");
    const q = (s: string) => { const p = parseLogQuery(new URLSearchParams(s)); if (!p.ok) throw new Error(p.error); return p.query; };
    db.runtime.mockResolvedValue([
      { id: BigInt(8), slot: "web-prod", at: at(5), level: "error", text: "boom", copy: 1 },
      { id: BigInt(6), slot: "web-prod", at: at(4), level: "info", text: "hi", copy: 1 },
    ]);
    db.runtimeNewest.mockResolvedValue({ id: BigInt(11) });
    const first = await readHostingLogs("org", "web", q("environment=production"));
    if (!first.ok) throw new Error(first.error);
    expect(first.lines.map((l) => l.id)).toEqual(["6", "8"]);
    expect(first.lines[0]).toMatchObject({ environment: "Production" });
    // The cursor is the newest line stored, so following never repeats or skips what came in meanwhile.
    expect(first.cursor).toBe("11");
    const firstWhere = (db.runtime.mock.calls[0]![0] as { where: Record<string, unknown> }).where;
    expect(firstWhere).toMatchObject({ slot: { in: ["web-prod"] } });
    expect(firstWhere.at).toBeDefined();

    db.runtime.mockResolvedValue([{ id: BigInt(12), slot: "web-prod", at: at(3), level: "error", text: "late minute", copy: 2 }]);
    const next = await readHostingLogs("org", "web", q("environment=production&after=11&level=error"));
    if (!next.ok) throw new Error(next.error);
    const call = db.runtime.mock.calls[1]![0] as { where: Record<string, unknown>; orderBy: unknown };
    expect(call.where).toMatchObject({ id: { gt: BigInt(11) }, level: { in: ["error", "dropped"] } });
    expect(call.where.at).toBeUndefined();
    expect(call.orderBy).toEqual([{ id: "asc" }]);
    expect(next.cursor).toBe("12");
    expect(next.lines[0]).toMatchObject({ text: "late minute", copy: 2 });
  });

  it("reads requests for previews with the status filter", async () => {
    const { readHostingLogs } = await import("../hostingApiStore");
    const { parseLogQuery } = await import("../hostingApi");
    const p = parseLogQuery(new URLSearchParams("kind=requests&environment=previews&status=5xx&find=cart"));
    if (!p.ok) throw new Error(p.error);
    db.requests.mockResolvedValue([{ id: BigInt(3), slot: "web-pr-3", at: at(1), method: "GET", path: "/cart", status: 502, ms: 40, bytes: 10, kind: "error" }]);
    db.requestsNewest.mockResolvedValue({ id: BigInt(3) });
    const out = await readHostingLogs("org", "web", p.query);
    if (!out.ok) throw new Error(out.error);
    expect(out.lines[0]).toMatchObject({ environment: "Preview", status: 502, path: "/cart" });
    expect((db.requests.mock.calls[0]![0] as { where: Record<string, unknown> }).where).toMatchObject({ slot: { in: ["web-pr-3"] }, status: { gte: 500 }, AND: [{ path: { contains: "cart", mode: "insensitive" } }] });
    const bad = parseLogQuery(new URLSearchParams("environment=staging"));
    if (!bad.ok) throw new Error(bad.error);
    expect(await readHostingLogs("org", "web", bad.query)).toEqual({ ok: false, error: "environment_not_found" });
  });

  it("lists each environment's variables with plain values and secrets by name only", async () => {
    db.app.mockResolvedValue({ id: "app1", name: "Web", slug: "web", variables: { "*": { LOG_LEVEL: "info" } }, secretNames: ["STRIPE_KEY"] });
    db.targets.mockResolvedValue([{ environmentId: "env-prod" }, { environmentId: "env-dev" }]);
    db.envs.mockResolvedValue([{ id: "env-prod", name: "Production", slug: "production", tier: "prod" }, { id: "env-dev", name: "Development", slug: "development", tier: "dev" }]);
    db.secrets.mockResolvedValue([{ name: "STRIPE_KEY", environmentId: "env-prod" }]);
    const { hostingEnvVariables } = await import("../hostingApiStore");
    const r = await hostingEnvVariables("org", "web");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.environments.map((e) => e.slug)).toEqual(["development", "production"]);
    const byKey = new Map(r.variables.map((v) => [v.key, v]));
    expect(byKey.get("API_URL")!.values["env-prod"]).toMatchObject({ secret: false, value: "https://api.acme.test" });
    expect(byKey.get("LOG_LEVEL")!.values["env-dev"]).toMatchObject({ source: "app_all", value: "info" });
    expect(byKey.get("DEBUG")!.missingIn).toEqual(["env-prod"]);
    const secret = [...byKey.values()].find((v) => Object.values(v.values).some((c) => c?.secret))!;
    expect(secret.values["env-prod"]).toEqual({ source: "secret", secret: true, value: null });
    expect(secret.values["env-dev"]).toBeNull();
    expect(JSON.stringify(r)).not.toMatch(/sk_|STRIPE_KEY":"[^"]/);
    expect((await hostingEnvVariables("org", "../x")).ok).toBe(false);
  });

  it("changes one app variable only if nobody saved meanwhile, and audits the name, never the value", async () => {
    const { changeHostingVariable } = await import("../hostingApiStore");
    const stamp = new Date(Date.UTC(2026, 11, 8, 9));
    db.app.mockImplementation(async (a: { select?: Record<string, unknown> }) => a.select?.updatedAt
      ? { variables: { "*": { LOG_LEVEL: "info" } }, updatedAt: stamp }
      : { id: "app1", name: "Web", slug: "web" });
    db.save.mockResolvedValue({ count: 1 });
    const actor = { userId: "u1", apiKeyId: "k1" };
    const out = await changeHostingVariable("org", actor, "web", { action: "set", key: "FEATURE_X", value: "on", environment: "production", plain: false });
    expect(out).toMatchObject({ ok: true, change: "added", environment: { slug: "production" }, message: "Added FEATURE_X in Production. It applies from the next deploy." });
    const save = db.save.mock.calls[0]![0] as { where: Record<string, unknown>; data: { variables: unknown } };
    expect(save.where).toMatchObject({ id: "app1", organizationId: "org", updatedAt: stamp });
    expect(save.data.variables).toEqual({ "*": { LOG_LEVEL: "info" }, "env-prod": { FEATURE_X: "on" } });
    const entry = db.audit.mock.calls[0]![0] as { detailJson: unknown; summary: string; actorUserId: string };
    expect(entry.actorUserId).toBe("u1");
    expect(JSON.stringify(entry)).not.toContain("\"on\"");
    expect(entry.detailJson).toMatchObject({ names: ["env-prod:FEATURE_X"], via: "api_key", apiKeyId: "k1" });

    // A credential-looking value is held back; an unknown environment is refused; nothing is saved.
    db.save.mockClear();
    expect(await changeHostingVariable("org", actor, "web", { action: "set", key: "STRIPE_KEY", value: "sk_live_x", environment: "*", plain: false })).toMatchObject({ ok: false, error: "looks_like_secret" });
    expect(await changeHostingVariable("org", actor, "web", { action: "set", key: "A", value: "1", environment: "staging", plain: false })).toMatchObject({ ok: false, error: "environment_not_found" });
    expect(db.save).not.toHaveBeenCalled();

    // Somebody saved in between twice: the change is not forced through.
    db.save.mockResolvedValue({ count: 0 });
    expect(await changeHostingVariable("org", actor, "web", { action: "remove", key: "LOG_LEVEL", environment: "*" })).toMatchObject({ ok: false, error: "changed_meanwhile" });
    expect(db.save).toHaveBeenCalledTimes(2);
  });
});
