/**
 * V19 Watch against a real PostgreSQL (opt-in: V19_WATCH_PG_URL, for example the Docker database the PR proof uses).
 * Real Prisma, real tables from the migration, real audit rows; the HTTP probe and the governed rollback are
 * stand-ins so the run is deterministic.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/lib/prismaClient";

const binding = vi.hoisted(() => ({ client: null as PrismaClient | null, webhooks: [] as Array<{ eventKind: string; data: Record<string, unknown> }> }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: new Proxy({}, { get(_t, key) { const c = binding.client; if (!c) throw new Error("unbound"); const v: unknown = Reflect.get(c, key); return typeof v === "function" ? v.bind(c) : v; } }) }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: async (e: { eventKind: string; data: Record<string, unknown> }) => { binding.webhooks.push(e); return { delivered: 0 }; } }));

const url = process.env.V19_WATCH_PG_URL;
const suite = url ? describe : describe.skip;

suite("V19 Watch on PostgreSQL", () => {
  const org = `org_watch_${Date.now().toString(36)}`;
  const env = `env_${org}`;
  const t0 = new Date(Date.now() - 20 * 60_000);
  let store: typeof import("../watchStore");
  let statusPage: typeof import("../watchStatusPage");

  beforeAll(async () => {
    const { createDatabaseClient } = await import("@/lib/database/createDatabaseClient");
    binding.client = createDatabaseClient(url);
    store = await import("../watchStore");
    statusPage = await import("../watchStatusPage");
    const db = binding.client;
    await db.$executeRawUnsafe(`INSERT INTO "Organization" ("id","name","slug","createdAt","updatedAt") VALUES ($1,$1,$1,now(),now()) ON CONFLICT DO NOTHING`, org).catch(() => undefined);
    await db.environment.create({ data: { id: env, organizationId: org, name: "Production", slug: "production", tier: "prod" } as never });
    // Two successful releases: the good one an hour ago, the bad one 15 minutes ago.
    for (const [id, sha, completedAt] of [["dep_good", "a".repeat(40), new Date(t0.getTime() - 60 * 60_000)], ["dep_bad", "b".repeat(40), new Date(t0.getTime() + 5 * 60_000)]] as const) {
      await db.deploymentExecution.create({ data: { id: `${id}_${org}`, organizationId: org, environmentId: env, repositoryFullName: "acme/checkout", status: "completed", conclusion: "success", sourceCommitSha: sha, sourceRef: "main", sourceKind: "branch", deployMode: "workflow", source: "dashboard", triggeredByUserId: "user_owner", completedAt, createdAt: completedAt } as never });
    }
  }, 60_000);

  afterAll(async () => { await binding.client?.$disconnect(); });

  it("ties each run to the live release, judges it and rolls back a failing new release once", async () => {
    const created = await store.saveService({ organizationId: org, userId: "user_owner", canDeploy: true }, null, { name: "Checkout API", environmentId: env, repositoryFullName: "acme/checkout", rollbackMode: "rollback", windowMinutes: 30 });
    expect(created.ok).toBe(true);
    const serviceId = (created as { id: string }).id;
    expect(await store.saveCheck({ organizationId: org, userId: "user_owner" }, serviceId, null, { name: "Health", url: "https://checkout.acme.com/health", mustContain: "ok" })).toMatchObject({ ok: true });
    // A check URL inside a network is refused when saved.
    expect(await store.saveCheck({ organizationId: org, userId: "user_owner" }, serviceId, null, { name: "Bad", url: "https://169.254.169.254/latest" })).toEqual({ ok: false, error: "url_invalid" });

    const rollbacks: Array<{ executionId: string; userId: string; idempotencyKey: string }> = [];
    const rollback = async (r: { executionId: string; userId: string; idempotencyKey: string }) => { rollbacks.push(r); return { outcome: "rollback_started" as const, detail: null, rollbackExecutionId: "dep_rollback" }; };
    const down = async () => ({ kind: "response" as const, status: 503, latencyMs: 40, body: "down" });

    // Two runs five minutes apart, both failing, while the bad release is live.
    const first = await store.runWatch({ probe: down, rollback }, new Date());
    expect(first.ran).toBe(1);
    await binding.client!.watchCheck.updateMany({ where: { serviceId }, data: { lastRunAt: new Date(Date.now() - 6 * 60_000) } });
    const second = await store.runWatch({ probe: down, rollback }, new Date());
    expect(second).toMatchObject({ ran: 1, failed: 1, acted: 1 });

    const samples = await binding.client!.watchSample.findMany({ where: { serviceId } });
    expect(samples).toHaveLength(2);
    expect(new Set(samples.map((s) => s.executionId))).toEqual(new Set([`dep_bad_${org}`]));
    expect(samples.every((s) => s.failure === "unexpected_status" && s.statusCode === 503)).toBe(true);

    // Rolled back to the good release, as the member who turned it on, once.
    expect(rollbacks).toEqual([{ organizationId: org, userId: "user_owner", executionId: `dep_good_${org}`, idempotencyKey: expect.stringMatching(/^v19-watch-/) }]);
    const trigger = await binding.client!.watchTrigger.findFirstOrThrow({ where: { serviceId } });
    expect(trigger).toMatchObject({ action: "rollback", outcome: "rollback_started", rollbackExecutionId: "dep_rollback", executionId: `dep_bad_${org}` });
    expect(binding.webhooks).toEqual([expect.objectContaining({ eventKind: "deployment.watch_failing", data: expect.objectContaining({ deploymentExecutionId: `dep_bad_${org}`, action: "rollback", outcome: "rollback_started" }) })]);
    const audit = await binding.client!.auditEvent.findMany({ where: { organizationId: org, kind: { startsWith: "watch." } }, select: { kind: true } });
    expect(audit.map((a) => a.kind).sort()).toEqual(["watch.check_created", "watch.release_failing", "watch.service_created"]);

    // A third failing run acts on nothing new.
    await binding.client!.watchCheck.updateMany({ where: { serviceId }, data: { lastRunAt: new Date(Date.now() - 6 * 60_000) } });
    expect((await store.runWatch({ probe: down, rollback }, new Date())).acted).toBe(0);
    expect(rollbacks).toHaveLength(1);

    // The signal other products read, and the per-release table.
    const [signal] = await store.readWatchSignals(org, { repositoryFullName: "acme/checkout" });
    expect(signal).toMatchObject({ service: "Checkout API", verdict: "failing", release: { executionId: `dep_bad_${org}`, commitSha: "b".repeat(40) }, probes: { runs: 3, failed: 3 } });
    expect(await store.watchSignalsForCommit(org, "b".repeat(40))).toHaveLength(1);
    expect(await store.perReleaseHistory(serviceId)).toEqual([expect.objectContaining({ executionId: `dep_bad_${org}`, runs: 3, failed: 3 })]);

    // A published status page reads the same runs through the /status engine.
    const page = await store.saveStatusPage({ organizationId: org, userId: "user_owner" }, null, { slug: `acme-${org.slice(-6)}`, title: "Acme status", serviceIds: [serviceId], published: true });
    expect(page.ok).toBe(true);
    const publicPage = await statusPage.loadPublicWatchPage((page as { slug: string }).slug);
    expect(publicPage).toMatchObject({ title: "Acme status", overall: "down", components: [{ name: "Checkout API", status: "down" }] });
    expect(publicPage!.components[0]!.bars.at(-1)!.state).toBe("down");
    await store.saveStatusPage({ organizationId: org, userId: "user_owner" }, (page as { id: string }).id, { slug: (page as { slug: string }).slug, title: "Acme status", serviceIds: [serviceId], published: false });
    expect(await statusPage.loadPublicWatchPage((page as { slug: string }).slug)).toBeNull();
  }, 60_000);

  it("runs a check by hand and lets a person roll back a release Watch only told them about", async () => {
    const db = binding.client!;
    for (const [id, sha, completedAt] of [["srch_good", "c".repeat(40), new Date(t0.getTime() - 60 * 60_000)], ["srch_bad", "d".repeat(40), new Date(t0.getTime() + 5 * 60_000)]] as const) {
      await db.deploymentExecution.create({ data: { id: `${id}_${org}`, organizationId: org, environmentId: env, repositoryFullName: "acme/search", status: "completed", conclusion: "success", sourceCommitSha: sha, sourceRef: "main", sourceKind: "branch", deployMode: "workflow", source: "dashboard", triggeredByUserId: "user_owner", completedAt, createdAt: completedAt } as never });
    }
    const ctx = { organizationId: org, userId: "user_ops" };
    const created = await store.saveService({ ...ctx, canDeploy: false }, null, { name: "Search", environmentId: env, repositoryFullName: "acme/search", rollbackMode: "notify", windowMinutes: 30 });
    const serviceId = (created as { id: string }).id;
    const check = await store.saveCheck(ctx, serviceId, null, { name: "Search page", url: "https://search.acme.com/" });
    const checkId = (check as { id: string }).id;
    const down = async () => ({ kind: "response" as const, status: 500, latencyMs: 30, body: null });

    // Run now: recorded against the live release, then refused for 30 seconds.
    const ran = await store.runCheckNow(ctx, checkId, down);
    expect(ran).toMatchObject({ ok: true, result: { ok: false, failure: "unexpected_status", statusCode: 500 } });
    expect(await store.runCheckNow(ctx, checkId, down)).toEqual({ ok: false, error: "ran_recently" });
    expect(await store.runCheckNow({ organizationId: "org_other", userId: "x" }, checkId, down)).toEqual({ ok: false, error: "not_found" });
    await db.watchCheck.update({ where: { id: checkId }, data: { lastRunAt: new Date(Date.now() - 6 * 60_000) } });
    const never = async () => { throw new Error("notify mode must not roll back"); };
    expect((await store.runWatch({ probe: down, rollback: never }, new Date())).acted).toBe(1);
    expect(await db.watchSample.count({ where: { serviceId, executionId: `srch_bad_${org}` } })).toBe(2);

    // The board shows the run strip and offers the person a rollback.
    const overview = await store.watchOverview(org);
    const row = overview.services.find((s) => s.id === serviceId)!;
    expect(row).toMatchObject({ currentOutcome: "notified", previous: { commitSha: "c".repeat(40) } });
    expect(row.checks[0]!.recent).toHaveLength(2);
    expect(row.checks[0]!.recent.every((r) => !r.ok)).toBe(true);

    const calls: Array<{ userId: string; executionId: string; idempotencyKey: string }> = [];
    const rollback = async (r: { userId: string; executionId: string; idempotencyKey: string }) => { calls.push(r); return { outcome: "rollback_waiting_approval" as const, detail: "deploy_approval_required", rollbackExecutionId: "dep_rb_2" }; };
    expect(await store.rollBackNow(ctx, serviceId, rollback)).toEqual({ ok: true, outcome: "rollback_waiting_approval", detail: "deploy_approval_required", rollbackExecutionId: "dep_rb_2" });
    expect(calls).toEqual([expect.objectContaining({ userId: "user_ops", executionId: `srch_good_${org}`, idempotencyKey: expect.stringMatching(/^v19-watch-manual-/) })]);
    expect(await store.rollBackNow(ctx, serviceId, rollback)).toEqual({ ok: false, error: "already_rolling_back" });
    expect(calls).toHaveLength(1);
    expect(await db.watchTrigger.findFirstOrThrow({ where: { serviceId } })).toMatchObject({ action: "manual_rollback", outcome: "rollback_waiting_approval", rollbackExecutionId: "dep_rb_2" });

    // The desktop "Needs you" list: the unhealthy service, what a rollback restores and what Watch already did.
    const attention = await store.watchAttention(org);
    expect(attention.find((a) => a.serviceId === serviceId)).toMatchObject({ service: "Search", repositoryFullName: "acme/search", verdict: "failing",
      release: { executionId: `srch_bad_${org}`, commitSha: "d".repeat(40) }, previous: { commitSha: "c".repeat(40) }, outcome: "rollback_waiting_approval" });
    expect(attention.every((a) => a.verdict === "failing" || a.verdict === "degraded")).toBe(true);
    expect(await store.watchAttention("org_other")).toEqual([]);
    const kinds = (await db.auditEvent.findMany({ where: { organizationId: org, kind: { in: ["watch.check_run_now", "watch.rollback_by_hand"] } }, select: { kind: true, actorUserId: true } }));
    expect(kinds).toEqual(expect.arrayContaining([{ kind: "watch.check_run_now", actorUserId: "user_ops" }, { kind: "watch.rollback_by_hand", actorUserId: "user_ops" }]));
  }, 60_000);
});
