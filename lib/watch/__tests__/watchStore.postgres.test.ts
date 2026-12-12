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
    process.env.CREDENTIAL_ENCRYPTION_KEY ??= "watch-test-key-".padEnd(40, "k");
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
    expect(binding.webhooks.filter((w) => w.eventKind.startsWith("deployment."))).toEqual([expect.objectContaining({ eventKind: "deployment.watch_failing", data: expect.objectContaining({ deploymentExecutionId: `dep_bad_${org}`, action: "rollback", outcome: "rollback_started" }) })]);
    const audit = await binding.client!.auditEvent.findMany({ where: { organizationId: org, kind: { startsWith: "watch." } }, select: { kind: true } });
    expect(audit.map((a) => a.kind).sort()).toEqual(["watch.check_created", "watch.check_down", "watch.release_failing", "watch.service_created"]);
    // The same two failed runs opened one outage, dated from the first failed run.
    const outage = await binding.client!.watchOutage.findFirstOrThrow({ where: { serviceId } });
    expect(outage).toMatchObject({ checkName: "Health", resolvedAt: null, failure: "unexpected_status", statusCode: 503, failedRuns: 2, executionId: `dep_bad_${org}` });
    expect(binding.webhooks.filter((w) => w.eventKind === "watch.check_down")).toHaveLength(1);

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
  it("opens one outage after enough failed runs, tells people once, and closes it at the first good run", async () => {
    const db = binding.client!;
    const hosting = await import("@/lib/hosting/hostingAlertsStore");
    const outages = await import("../watchOutageStore");
    const sent: Array<{ to: string; subject: string; agent?: string }> = [];
    hosting._setAlertDelivery(async (to, message) => { sent.push({ to: to.email ? "email" : to.slackUrl ? "slack" : "webhook", subject: message.subject, ...(to.userAgent ? { agent: to.userAgent } : {}) }); return true; });
    const ctx = { organizationId: org, userId: "user_owner" };

    // Settings: refused when wrong, sealed when saved, the signing secret shown once.
    expect(await outages.saveAlertSettings(ctx, { slackUrl: "https://example.com/hook" })).toEqual({ ok: false, error: "invalid_slack_url" });
    expect(await outages.saveAlertSettings(ctx, { afterFailures: 9 })).toEqual({ ok: false, error: "invalid_after_failures" });
    expect(await outages.sendTestAlert({ organizationId: `${org}_nobody`, userId: "u" })).toEqual({ ok: true, delivered: ["email:0"] });
    const slack = "https://hooks.slack.com/services/T000/B000/XXXXsecret";
    const saved = await outages.saveAlertSettings(ctx, { email: false, slackUrl: slack, webhookUrl: "https://ops.acme.com/v19/watch", afterFailures: 2 });
    expect(saved).toEqual({ ok: true, webhookSecret: expect.stringMatching(/^whsec_/) });
    const stored = await db.watchAlertSettings.findUniqueOrThrow({ where: { organizationId: org } });
    expect(JSON.stringify(stored)).not.toContain("hooks.slack.com");
    expect(JSON.stringify(stored)).not.toContain((saved as { webhookSecret: string }).webhookSecret);
    // Saving again without addresses keeps them and makes no new secret.
    expect(await outages.saveAlertSettings(ctx, { email: false, afterFailures: 2 })).toEqual({ ok: true });
    expect(await outages.alertSettingsView(org)).toEqual({ email: false, slack: "hooks.slack.com/…/cret", webhook: "ops.acme.com/…/atch", afterFailures: 2 });
    expect(await outages.sendTestAlert(ctx)).toEqual({ ok: true, delivered: ["slack", "webhook"] });
    expect(sent.map((s) => s.to)).toEqual(["slack", "webhook"]);
    expect(sent[1]).toMatchObject({ subject: "[Test] V19 Watch alerts reach you", agent: "V19-Watch-Alerts" });
    sent.length = 0;

    const created = await store.saveService({ ...ctx, canDeploy: false }, null, { name: "Billing", environmentId: env, repositoryFullName: "acme/billing", rollbackMode: "off", windowMinutes: 30 });
    const serviceId = (created as { id: string }).id;
    const checkId = ((await store.saveCheck(ctx, serviceId, null, { name: "Invoices", url: "https://billing.acme.com/health?token=hidden" })) as { id: string }).id;
    const never = async () => { throw new Error("no rollback here"); };
    const down = async () => ({ kind: "response" as const, status: 502, latencyMs: 20, body: null });
    const up = async () => ({ kind: "response" as const, status: 200, latencyMs: 20, body: "ok" });
    const again = () => db.watchCheck.updateMany({ where: { id: checkId }, data: { lastRunAt: new Date(Date.now() - 6 * 60_000) } });
    const before = binding.webhooks.length;

    // One failed run is not an outage yet.
    await store.runWatch({ probe: down, rollback: never }, new Date());
    expect(await db.watchOutage.count({ where: { checkId } })).toBe(0);
    expect(sent).toEqual([]);
    // The second is: one outage, each destination told once.
    await again();
    await store.runWatch({ probe: down, rollback: never }, new Date());
    const open = await db.watchOutage.findFirstOrThrow({ where: { checkId } });
    expect(open).toMatchObject({ resolvedAt: null, failedRuns: 2, statusCode: 502, delivered: ["slack", "webhook"] });
    expect(sent).toEqual([{ to: "slack", subject: "Down: Billing in Production · Invoices" }, { to: "webhook", subject: "Down: Billing in Production · Invoices", agent: "V19-Watch-Alerts" }]);
    // A third failed run counts, and tells nobody again.
    await again();
    await store.runWatch({ probe: down, rollback: never }, new Date());
    expect(await db.watchOutage.findMany({ where: { checkId } })).toEqual([expect.objectContaining({ id: open.id, failedRuns: 3, resolvedAt: null })]);
    expect(sent).toHaveLength(2);

    // The board: down since, the 30-day number, the timeline.
    let overview = await store.watchOverview(org);
    let row = overview.services.find((s) => s.id === serviceId)!;
    expect(row.checks[0]).toMatchObject({ downSince: open.startedAt, uptime30d: { runs: 3, failed: 3, percent: 0 } });
    expect(overview.outages!.find((o) => o.id === open.id)).toMatchObject({ serviceName: "Billing", checkName: "Invoices", resolvedAt: null });
    expect(overview.alerts).toMatchObject({ email: false, afterFailures: 2 });

    // Muted for planned work: recovery is recorded, nobody is told.
    expect(await outages.muteService(ctx, serviceId, 45)).toEqual({ ok: false, error: "invalid_payload" });
    expect(await outages.muteService({ organizationId: "org_other", userId: "x" }, serviceId, 60)).toEqual({ ok: false, error: "not_found" });
    expect(await outages.muteService(ctx, serviceId, 60)).toMatchObject({ ok: true });
    await again();
    await store.runWatch({ probe: up, rollback: never }, new Date());
    const closed = await db.watchOutage.findUniqueOrThrow({ where: { id: open.id } });
    expect(closed).toMatchObject({ closedBy: "recovered", delivered: ["slack", "webhook", "resolved:muted"] });
    expect(closed.resolvedAt).not.toBeNull();
    expect(sent).toHaveLength(2);
    overview = await store.watchOverview(org);
    row = overview.services.find((s) => s.id === serviceId)!;
    expect(row.alertsMutedUntil).not.toBeNull();
    expect(row.checks[0]).toMatchObject({ downSince: null, uptime30d: { runs: 4, failed: 3, percent: 25 } });

    // Alerts back on: the next outage and its recovery both reach people; webhooks carry the host, never the address.
    expect(await outages.muteService(ctx, serviceId, 0)).toEqual({ ok: true, alertsMutedUntil: null });
    expect(await db.watchAlertMute.count({ where: { serviceId } })).toBe(0);
    for (const probe of [down, down, up]) { await again(); await store.runWatch({ probe, rollback: never }, new Date()); }
    expect(sent.map((s) => s.subject)).toEqual(["Down: Billing in Production · Invoices", "Down: Billing in Production · Invoices", "Down: Billing in Production · Invoices", "Down: Billing in Production · Invoices", "Recovered: Billing in Production · Invoices is answering again", "Recovered: Billing in Production · Invoices is answering again"]);
    const events = binding.webhooks.slice(before).filter((w) => w.eventKind.startsWith("watch."));
    expect(events.map((w) => w.eventKind)).toEqual(["watch.check_down", "watch.check_recovered", "watch.check_down", "watch.check_recovered"]);
    expect(JSON.stringify(events)).not.toContain("token=hidden");
    expect(JSON.stringify(events)).toContain("billing.acme.com");

    // A check that is paused while down has its outage closed without an alert.
    for (const probe of [down, down]) { await again(); await store.runWatch({ probe, rollback: never }, new Date()); }
    expect(await db.watchOutage.count({ where: { checkId, resolvedAt: null } })).toBe(1);
    await db.watchCheck.update({ where: { id: checkId }, data: { enabled: false } });
    const told = sent.length;
    await store.runWatch({ probe: down, rollback: never }, new Date());
    expect(await db.watchOutage.count({ where: { checkId, resolvedAt: null } })).toBe(0);
    expect(await db.watchOutage.findFirstOrThrow({ where: { checkId }, orderBy: { startedAt: "desc" } })).toMatchObject({ closedBy: "check_removed" });
    expect(sent).toHaveLength(told);
    const kinds = (await db.auditEvent.findMany({ where: { organizationId: org, kind: { in: ["watch.alerts_updated", "watch.alert_test_sent", "watch.alerts_muted", "watch.check_recovered"] } }, select: { kind: true } })).map((a) => a.kind);
    expect(new Set(kinds)).toEqual(new Set(["watch.alerts_updated", "watch.alert_test_sent", "watch.alerts_muted", "watch.check_recovered"]));
    hosting._setAlertDelivery(null);
  }, 90_000);

  it("runs deeper checks: sealed headers, response time, JSON value, text that must not appear, certificate days", async () => {
    const db = binding.client!;
    const ctx = { organizationId: org, userId: "user_owner" };
    const created = await store.saveService({ ...ctx, canDeploy: false }, null, { name: "Ledger", environmentId: env, repositoryFullName: "acme/ledger", rollbackMode: "off", windowMinutes: 30 });
    const serviceId = (created as { id: string }).id;
    expect(await store.saveCheck(ctx, serviceId, null, { name: "Bad", url: "https://ledger.acme.com/health", headers: [{ name: "Host", value: "x" }] })).toEqual({ ok: false, error: "headers_invalid" });
    const base = { name: "Health", url: "https://ledger.acme.com/health", headers: [{ name: "Authorization", value: "Bearer s3cret-token" }], maxLatencyMs: 800, mustNotContain: "maintenance", jsonPath: "checks.db", jsonExpect: "up", certMinDays: 14 };
    const checkId = ((await store.saveCheck(ctx, serviceId, null, base)) as { id: string }).id;
    const row = await db.watchCheckRule.findUniqueOrThrow({ where: { checkId } });
    expect(row).toMatchObject({ headerNames: ["Authorization"], maxLatencyMs: 800, jsonPath: "checks.db", certMinDays: 14 });
    expect(row.headersSealed).not.toContain("s3cret");

    const seen: Array<{ headers?: unknown; readBody?: boolean }> = [];
    let answer = { body: '{"checks":{"db":"up"}}', latencyMs: 200, certValidTo: new Date(Date.now() + 60 * 86_400_000) };
    const probe = async (c: { headers?: unknown; readBody?: boolean }) => { seen.push({ headers: c.headers, readBody: c.readBody }); return { kind: "response" as const, status: 200, ...answer }; };
    const never = async () => { throw new Error("no rollback"); };
    const again = () => db.watchCheck.updateMany({ where: { id: checkId }, data: { lastRunAt: new Date(Date.now() - 6 * 60_000) } });

    await store.runWatch({ probe, rollback: never }, new Date());
    expect(seen.at(-1)).toEqual({ headers: [{ name: "Authorization", value: "Bearer s3cret-token" }], readBody: true });
    expect((await db.watchSample.findFirstOrThrow({ where: { checkId }, orderBy: { at: "desc" } })).ok).toBe(true);
    const overview = await store.watchOverview(org);
    const shown = overview.services.find((s) => s.id === serviceId)!.checks[0]!;
    expect(shown).toMatchObject({ headerNames: ["Authorization"], certDaysLeft: 59, rulesKnown: true, rulesSummary: 'sends Authorization · answers within 800 ms · never contains "maintenance" · checks.db is up · certificate has 14+ days left' });
    expect(JSON.stringify(overview)).not.toContain("s3cret");

    for (const [next, failure] of [[{ body: '{"checks":{"db":"down"}}' }, "json_mismatch"], [{ body: '{"checks":{"db":"up"},"m":"maintenance"}' }, "forbidden_text"], [{ latencyMs: 1200 }, "too_slow"], [{ certValidTo: new Date(Date.now() + 3 * 86_400_000) }, "certificate_expiring"]] as const) {
      answer = { body: '{"checks":{"db":"up"}}', latencyMs: 200, certValidTo: new Date(Date.now() + 60 * 86_400_000), ...next };
      await again();
      await store.runWatch({ probe, rollback: never }, new Date());
      expect(await db.watchSample.findFirstOrThrow({ where: { checkId }, orderBy: { at: "desc" } })).toMatchObject({ ok: false, failure });
    }

    // Saving again without headers keeps them; an empty list removes them.
    expect(await store.saveCheck(ctx, serviceId, checkId, { ...base, headers: undefined, maxLatencyMs: null })).toEqual({ ok: true, id: checkId });
    expect(await db.watchCheckRule.findUniqueOrThrow({ where: { checkId } })).toMatchObject({ headerNames: ["Authorization"], maxLatencyMs: null });
    expect(await store.saveCheck(ctx, serviceId, checkId, { ...base, headers: [] })).toEqual({ ok: true, id: checkId });
    expect(await db.watchCheckRule.findUniqueOrThrow({ where: { checkId } })).toMatchObject({ headerNames: [], headersSealed: null });

    // Sealed headers that can't be opened: the run is recorded as failed and nothing is sent.
    await db.watchCheckRule.update({ where: { checkId }, data: { headersSealed: "v2.broken", headerNames: ["Authorization"] } });
    const sent = seen.length;
    await again();
    await store.runWatch({ probe, rollback: never }, new Date());
    expect(seen).toHaveLength(sent);
    expect(await db.watchSample.findFirstOrThrow({ where: { checkId }, orderBy: { at: "desc" } })).toMatchObject({ ok: false, failure: "headers_unreadable" });

    expect(await store.deleteCheck(ctx, serviceId, checkId)).toBe(true);
    expect(await db.watchCheckRule.count({ where: { checkId } })).toBe(0);
  }, 90_000);

  it("posts status page incidents with a timeline, confirms subscribers by token and shows open incidents first", async () => {
    const db = binding.client!;
    process.env.SUPPORT_TOKEN_SECRET ??= "watch-page-test-secret-123";
    const inc = await import("../watchPageIncidentStore");
    const tokens = await import("../watchPageTokens");
    const ctx = { organizationId: org, userId: "user_owner" };
    const svc = await store.saveService({ ...ctx, canDeploy: true }, null, { name: "Incident API", environmentId: env, repositoryFullName: "acme/incident-api", rollbackMode: "notify", windowMinutes: 30 });
    if (!svc.ok) throw new Error(String(svc.error));
    const slug = `inc-${Date.now().toString(36)}`;
    const page = await store.saveStatusPage(ctx, null, { slug, title: "Acme", serviceIds: [svc.id], published: true });
    if (!page.ok) throw new Error(String(page.error));

    expect(await inc.postIncident(ctx, page.id, { title: "Slow", impact: "major", serviceIds: ["elsewhere"], message: "m" })).toEqual({ ok: false, error: "services_invalid" });
    const posted = await inc.postIncident(ctx, page.id, { title: "Checkout slow", impact: "major", serviceIds: [svc.id], message: "Looking into it" });
    if (!posted.ok) throw new Error(posted.error);
    expect(await inc.postIncident({ organizationId: `${org}_other`, userId: "x" }, page.id, { title: "x", impact: "minor", serviceIds: [svc.id], message: "m" })).toEqual({ ok: false, error: "not_found" });

    const shown = await statusPage.loadPublicWatchPage(slug);
    expect(shown?.overall).toBe("down");
    expect(shown?.incidents?.open.map((i) => i.title)).toEqual(["Checkout slow"]);
    expect(shown?.incidents?.open[0].services).toEqual(["Incident API"]);

    expect(await inc.updateIncident(ctx, posted.id, { state: "identified", message: "A bad index" })).toMatchObject({ ok: true });
    expect(await inc.updateIncident(ctx, posted.id, { state: "resolved", message: "Fixed" })).toMatchObject({ ok: true });
    expect(await inc.updateIncident(ctx, posted.id, { state: "monitoring", message: "again" })).toEqual({ ok: false, error: "already_resolved" });
    const after = await statusPage.loadPublicWatchPage(slug);
    expect(after?.incidents?.open).toEqual([]);
    expect(after?.incidents?.past[0].updates.map((u) => u.state)).toEqual(["investigating", "identified", "resolved"]);

    // Subscribers: a confirm token for this page confirms; an unsubscribe token stops it; a forged one does nothing.
    const secret = process.env.SUPPORT_TOKEN_SECRET!;
    expect(await inc.applySubscriptionToken("confirm", tokens.issuePageToken(secret, "confirm", page.id, "dana@example.com"))).toEqual({ result: "confirmed", slug });
    expect((await inc.readPageIncidents(org))?.subscribers[page.id]).toBe(1);
    expect(await inc.applySubscriptionToken("unsubscribe", tokens.issuePageToken(secret, "confirm", page.id, "dana@example.com"))).toEqual({ result: "invalid" });
    expect(await inc.applySubscriptionToken("unsubscribe", tokens.issuePageToken(secret, "unsubscribe", page.id, "dana@example.com"))).toEqual({ result: "unsubscribed", slug });
    expect((await inc.readPageIncidents(org))?.subscribers[page.id]).toBeUndefined();

    expect(await store.deleteStatusPage(ctx, page.id)).toBe(true);
    expect(await db.watchPageIncident.count({ where: { pageId: page.id } })).toBe(0);
    expect(await db.watchPageSubscriber.count({ where: { pageId: page.id } })).toBe(0);
  }, 60_000);

  it("heartbeats: a job pings, turns late once its time runs out, alerts once, recovers on the next good ping", async () => {
    const db = binding.client!;
    const hosting = await import("@/lib/hosting/hostingAlertsStore");
    const hb = await import("../watchHeartbeatStore");
    const sent: string[] = [];
    hosting._setAlertDelivery(async (_to, message) => { sent.push(message.subject); return true; });
    const ctx = { organizationId: org, userId: "user_owner" };
    const svc = await store.saveService({ ...ctx, canDeploy: false }, null, { name: "Reports", environmentId: env, repositoryFullName: "acme/reports", rollbackMode: "off", windowMinutes: 30 });
    if (!svc.ok) throw new Error("no service");

    expect(await hb.saveHeartbeat(ctx, svc.id, null, { name: "", everyMinutes: 60, graceMinutes: 5 })).toEqual({ ok: false, error: "name_invalid" });
    const made = await hb.saveHeartbeat(ctx, svc.id, null, { name: "Nightly export", everyMinutes: 60, graceMinutes: 5 });
    if (!made.ok || !made.pingUrl) throw new Error("not saved");
    const token = made.pingUrl.split("/").pop()!;
    const row = await db.watchHeartbeat.findUniqueOrThrow({ where: { id: made.id } });
    expect(JSON.stringify(row)).not.toContain(token);

    const t = row.createdAt.getTime();
    expect(await hb.recordPing("hb_" + "x".repeat(40), "ok", new Date(t + 1000))).toBe("unknown");
    expect(await hb.recordPing(token, "ok", new Date(t + 60_000))).toBe("ok");
    // A ping right after is answered but not stored.
    expect(await hb.recordPing(token, "ok", new Date(t + 61_000))).toBe("ok");
    expect(await db.watchHeartbeatPing.count({ where: { heartbeatId: made.id } })).toBe(1);
    expect((await db.watchHeartbeat.findUniqueOrThrow({ where: { id: made.id } })).state).toBe("up");

    // 66 minutes after the good ping it is late: one alert; a second sweep says nothing more.
    expect((await hb.sweepHeartbeats(new Date(t + 60_000 + 66 * 60_000))).late).toBe(1);
    expect((await hb.sweepHeartbeats(new Date(t + 60_000 + 70 * 60_000))).late).toBe(0);
    expect(sent).toEqual(["Late: Reports in Production · Nightly export did not check in", "Late: Reports in Production · Nightly export did not check in"]);
    sent.length = 0;
    expect((await hb.readHeartbeats(org, new Date(t + 60_000 + 70 * 60_000)))!.find((h) => h.id === made.id)).toMatchObject({ state: "late" });

    // A failure while late is the same stretch; the next good ping recovers it.
    expect(await hb.recordPing(token, "fail", new Date(t + 80 * 60_000))).toBe("ok");
    expect(sent).toEqual([]);
    expect(await hb.recordPing(token, "ok", new Date(t + 81 * 60_000))).toBe("ok");
    expect(sent[0]).toBe("Recovered: Reports in Production · Nightly export checked in again");
    // A reported failure from a healthy heartbeat alerts at once.
    sent.length = 0;
    expect(await hb.recordPing(token, "fail", new Date(t + 82 * 60_000))).toBe("ok");
    expect(sent[0]).toBe("Failed: Reports in Production · Nightly export reported a failure");

    const kinds = (await db.auditEvent.findMany({ where: { organizationId: org, kind: { startsWith: "watch.heartbeat" } }, select: { kind: true } })).map((a) => a.kind).sort();
    expect(kinds).toEqual(["watch.heartbeat_created", "watch.heartbeat_failed", "watch.heartbeat_late", "watch.heartbeat_recovered"]);

    // A new address stops the old one; removing the service removes its heartbeats.
    const rotated = await hb.rotateHeartbeat(ctx, made.id);
    if (!rotated.ok) throw new Error("not rotated");
    expect(await hb.recordPing(token, "ok", new Date(t + 90 * 60_000))).toBe("unknown");
    expect(await store.deleteService(ctx, svc.id)).toBe(true);
    expect(await db.watchHeartbeat.count({ where: { serviceId: svc.id } })).toBe(0);
    hosting._setAlertDelivery(null);
  }, 60_000);
});
