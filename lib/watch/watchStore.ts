import "server-only";
/**
 * V19 Watch storage and runs. Composes watchKernel.ts (pure) with Prisma. Every settings change is audited
 * (`watch.*`); acting on a failing release is recorded once per service and release (WatchTrigger), audited and sent
 * as the `deployment.watch_failing` webhook. Audit and webhook writes are best-effort; check results are the record.
 */
import { prisma } from "@/lib/db";
import { metricChecksOverview, releaseMetricLines, runMetricChecks, type MetricQuery } from "@/lib/watch/watchMetricsServer";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { dispatchWebhookEvent } from "@/lib/webhooks/dispatchWebhookEvent";
import {
  canRunNow, checkDue, judgeProbe, MAX_CHECKS_PER_SERVICE, MAX_SERVICES, p95, releaseHealth, SAMPLE_RETENTION_DAYS, triggerDecision, validateCheck, validateService, validateStatusPage,
  type ReleaseHealth, type RollbackMode, type Traffic, type TriggerOutcome, type WatchSignal,
} from "./watchKernel";
import type { Prober } from "./watchProbe";
import { deleteServiceHeartbeats } from "./watchHeartbeatStore";
import { closeOrphanOutages, outageOverview, trackOutage } from "./watchOutageStore";
import { certDaysLeft, judgeRules, needsBody, rulesSummary, validateCheckRules, NO_RULES } from "./watchCheckRules";
import { openHeaders, readRules, recordCert, rulesOf, saveRules, type StoredRules } from "./watchCheckRulesStore";

type ProbeCheck = { id: string; organizationId: string; url: string; method: string; timeoutMs: number; mustContain: string | null; expectStatusMin: number; expectStatusMax: number };

/**
 * One run of a check with its deeper rules: headers opened (a run whose sealed headers can't be opened is recorded as
 * failed, never sent without them), status and text first, then the deeper rules on an answer that passed them.
 */
async function runProbe(probe: Prober, check: ProbeCheck, stored: StoredRules | undefined, now: Date): Promise<ReturnType<typeof judgeProbe>> {
  const rules = rulesOf(stored);
  const headers = await openHeaders(check.organizationId, check.id, stored);
  if (headers === "unreadable") return { ok: false, statusCode: null, latencyMs: null, failure: "headers_unreadable" };
  const raw = await probe({ url: check.url, method: check.method, timeoutMs: check.timeoutMs, mustContain: check.mustContain, headers, readBody: needsBody(check, rules) })
    .catch(() => ({ kind: "error" as const, failure: "connection_failed" as const, latencyMs: null }));
  const base = judgeProbe(check, raw);
  if (raw.kind !== "response") return base;
  if (raw.certValidTo && raw.certValidTo.getTime() !== stored?.certExpiresAt?.getTime()) await recordCert(check.organizationId, check.id, raw.certValidTo);
  if (!base.ok) return base;
  const failure = judgeRules(rules, { latencyMs: raw.latencyMs, body: raw.body, certValidTo: raw.certValidTo ?? null }, now);
  return failure ? { ...base, ok: false, failure } : base;
}

type Ctx = { organizationId: string; userId: string };
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DAY = 86_400_000;

async function audit(organizationId: string, actorUserId: string | null, kind: string, subjectKind: string, subjectId: string, summary: string, detailJson?: Record<string, unknown>) {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind, subjectId, summary, actorUserId, ...(detailJson ? { detailJson } : {}) }); } catch { /* best-effort */ }
}

// ---------- which release is live ----------

export interface Release { executionId: string; commitSha: string | null; liveSince: Date }

/** The newest successful deployment of the repository in the environment at `at`, and the one before it. */
export async function releasesAt(organizationId: string, environmentId: string, repositoryFullName: string, at: Date): Promise<{ current: Release | null; previous: Release | null }> {
  const rows = await prisma.deploymentExecution.findMany({
    where: { organizationId, environmentId, repositoryFullName, status: "completed", conclusion: "success", completedAt: { not: null, lte: at } },
    orderBy: { completedAt: "desc" }, take: 2, select: { id: true, sourceCommitSha: true, completedAt: true },
  });
  const of = (r: (typeof rows)[number] | undefined): Release | null => (r ? { executionId: r.id, commitSha: r.sourceCommitSha ?? null, liveSince: r.completedAt! } : null);
  return { current: of(rows[0]), previous: of(rows[1]) };
}

// ---------- traffic from V19 Hosting ----------

export async function hostingTraffic(organizationId: string, appId: string, environmentId: string, from: Date, to: Date): Promise<Traffic | null> {
  const targets = await prisma.hostingTarget.findMany({ where: { organizationId, appId, environmentId }, select: { serverId: true, slot: true } });
  if (!targets.length || to <= from) return null;
  const samples = await prisma.hostingSlotSample.findMany({ where: { organizationId, OR: targets, at: { gt: from, lte: to } }, select: { requests: true, status5xx: true, p95Ms: true }, take: 20_000 });
  if (!samples.length) return null;
  // p95 across the per-minute p95 values: an approximation, said so in the docs.
  return { requests: samples.reduce((n, s) => n + s.requests, 0), errors: samples.reduce((n, s) => n + s.status5xx, 0), p95Ms: p95(samples.filter((s) => s.p95Ms !== null && s.requests > 0).map((s) => s.p95Ms!)) };
}

// ---------- health of one service ----------

type ServiceRow = { id: string; organizationId: string; name: string; environmentId: string; repositoryFullName: string; hostingAppId: string | null; rollbackMode: string; windowMinutes: number; rollbackUserId: string | null };

export interface ServiceHealth { release: Release | null; previous: Release | null; health: ReleaseHealth }

export async function serviceHealth(service: ServiceRow, now: Date): Promise<ServiceHealth> {
  const { current, previous } = await releasesAt(service.organizationId, service.environmentId, service.repositoryFullName, now);
  // Judge the current release on its last 24 hours; without a V19 deployment, on the last hour of runs.
  const since = current ? new Date(Math.max(current.liveSince.getTime(), now.getTime() - DAY)) : new Date(now.getTime() - 3_600_000);
  const select = { at: true, checkId: true, ok: true, latencyMs: true } as const;
  const [probes, baselineProbes, traffic, baselineTraffic] = await Promise.all([
    prisma.watchSample.findMany({ where: { serviceId: service.id, at: { gte: since, lte: now }, ...(current ? { executionId: current.executionId } : {}) }, orderBy: { at: "asc" }, take: 2_000, select }),
    previous ? prisma.watchSample.findMany({ where: { serviceId: service.id, executionId: previous.executionId }, orderBy: { at: "desc" }, take: 300, select }) : Promise.resolve([]),
    service.hostingAppId ? hostingTraffic(service.organizationId, service.hostingAppId, service.environmentId, since, now) : Promise.resolve(null),
    service.hostingAppId && current ? hostingTraffic(service.organizationId, service.hostingAppId, service.environmentId, new Date(current.liveSince.getTime() - DAY), current.liveSince) : Promise.resolve(null),
  ]);
  const metrics = current ? await releaseMetricLines(service.id, current.executionId) : [];
  return { release: current, previous, health: releaseHealth({ probes, baselineProbes, traffic, baselineTraffic, metrics }) };
}

export function signalOf(service: ServiceRow, h: ServiceHealth, now: Date): WatchSignal {
  return {
    serviceId: service.id, service: service.name, environmentId: service.environmentId, repositoryFullName: service.repositoryFullName,
    verdict: h.health.verdict, reasons: h.health.reasons,
    release: h.release ? { executionId: h.release.executionId, commitSha: h.release.commitSha, liveSince: h.release.liveSince.toISOString() } : null,
    probes: h.health.probes, traffic: h.health.traffic, checkedAt: now.toISOString(),
  };
}

/** The Watch signal for every service matching the filter (worst first). Used by the API, release health and other products. */
export async function readWatchSignals(organizationId: string, filter: { serviceId?: string; environmentId?: string; repositoryFullName?: string } = {}, now = new Date()): Promise<WatchSignal[]> {
  const services = await prisma.watchService.findMany({ where: { organizationId, ...(filter.serviceId ? { id: filter.serviceId } : {}), ...(filter.environmentId ? { environmentId: filter.environmentId } : {}), ...(filter.repositoryFullName ? { repositoryFullName: filter.repositoryFullName } : {}) }, take: MAX_SERVICES });
  const signals = await Promise.all(services.map(async (s) => signalOf(s, await serviceHealth(s, now), now)));
  const rank = { failing: 0, degraded: 1, unknown: 2, healthy: 3 } as const;
  return signals.sort((a, b) => rank[a.verdict] - rank[b.verdict] || a.service.localeCompare(b.service));
}

/** A failing or degraded service as the desktop "Needs you" list shows it: one line, its first reason, and what a rollback would restore. */
export interface WatchAttention {
  serviceId: string; service: string; environment: string; repositoryFullName: string;
  verdict: "failing" | "degraded"; reasons: string[];
  release: { executionId: string; commitSha: string | null; liveSince: string } | null;
  previous: { commitSha: string | null } | null;
  /** What Watch already did for the live release (a rollback started, waiting on an approval...); null when nothing yet. */
  outcome: TriggerOutcome | null;
  checkedAt: string;
}

/** Services whose live release is failing or degraded, worst first. Healthy and "not enough data yet" are left out. */
export async function watchAttention(organizationId: string, now = new Date()): Promise<WatchAttention[]> {
  const services = await prisma.watchService.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: MAX_SERVICES });
  const judged = await Promise.all(services.map(async (s) => ({ s, h: await serviceHealth(s, now) })));
  const bad = judged.filter(({ h }) => h.health.verdict === "failing" || h.health.verdict === "degraded");
  if (!bad.length) return [];
  const [environments, triggers] = await Promise.all([
    prisma.environment.findMany({ where: { organizationId, id: { in: [...new Set(bad.map(({ s }) => s.environmentId))] } }, select: { id: true, name: true } }),
    prisma.watchTrigger.findMany({ where: { organizationId, OR: bad.filter(({ h }) => h.release).map(({ s, h }) => ({ serviceId: s.id, executionId: h.release!.executionId })) }, select: { serviceId: true, executionId: true, outcome: true } }),
  ]);
  return bad.map(({ s, h }): WatchAttention => ({
    serviceId: s.id, service: s.name, environment: environments.find((e) => e.id === s.environmentId)?.name ?? "Removed environment", repositoryFullName: s.repositoryFullName,
    verdict: h.health.verdict as "failing" | "degraded", reasons: h.health.reasons,
    release: h.release ? { executionId: h.release.executionId, commitSha: h.release.commitSha, liveSince: h.release.liveSince.toISOString() } : null,
    previous: h.previous ? { commitSha: h.previous.commitSha } : null,
    outcome: (h.release ? triggers.find((t) => t.serviceId === s.id && t.executionId === h.release!.executionId)?.outcome ?? null : null) as TriggerOutcome | null,
    checkedAt: now.toISOString(),
  })).sort((a, b) => (a.verdict === b.verdict ? 0 : a.verdict === "failing" ? -1 : 1) || a.service.localeCompare(b.service));
}

/** Watch's verdict for one deployed commit, for the desktop release health panel and the Agent's read_release_health. */
export async function watchSignalsForCommit(organizationId: string, commitSha: string, now = new Date()): Promise<WatchSignal[]> {
  const executions = await prisma.deploymentExecution.findMany({ where: { organizationId, sourceCommitSha: commitSha.toLowerCase(), status: "completed", conclusion: "success" }, orderBy: { completedAt: "desc" }, take: 10, select: { environmentId: true, repositoryFullName: true } });
  if (!executions.length) return [];
  const services = await prisma.watchService.findMany({ where: { organizationId, OR: executions.map((e) => ({ environmentId: e.environmentId, repositoryFullName: e.repositoryFullName })) }, take: 20 });
  const out: WatchSignal[] = [];
  for (const s of services) {
    const h = await serviceHealth(s, now);
    if (h.release?.commitSha?.toLowerCase() === commitSha.toLowerCase()) out.push(signalOf(s, h, now));
  }
  return out;
}

// ---------- the 5-minute run ----------

export type Rollback = (input: { organizationId: string; userId: string; executionId: string; idempotencyKey: string }) => Promise<{ outcome: Extract<TriggerOutcome, "rollback_started" | "rollback_waiting_approval" | "rollback_refused" | "actor_unavailable">; detail: string | null; rollbackExecutionId: string | null; /** What the rollback leaves as it is now (secrets, flags, migrations), when V19 found something. */ note?: string | null }>;

/** Stop starting new checks after this long, leaving time to judge services and roll back within the 300 s limit. */
export const WATCH_PROBE_BUDGET_MS = 180_000;

export async function runWatch(deps: { probe: Prober; rollback: Rollback; clock?: () => number; metricQuery?: MetricQuery }, now = new Date()): Promise<{ ran: number; failed: number; acted: number; pruned: number; metricsRan: number }> {
  const clock = deps.clock ?? Date.now;
  const startedAt = clock();
  const candidates = await prisma.watchCheck.findMany({ where: { enabled: true, OR: [{ lastRunAt: null }, { lastRunAt: { lte: new Date(now.getTime() - 4 * 60_000) } }] }, orderBy: { lastRunAt: { sort: "asc", nulls: "first" } }, take: 300 });
  // Deeper rules for the due checks; when they can't be read, no check runs this tick rather than run without its rules.
  const dueAll = candidates.filter((c) => checkDue(c, now));
  const rulesMap = await readRules(dueAll.map((c) => c.id));
  const due = rulesMap ? dueAll : [];
  const services = new Map((await prisma.watchService.findMany({ where: { id: { in: [...new Set(due.map((c) => c.serviceId))] } } })).map((s) => [s.id, s]));
  const releaseCache = new Map<string, Release | null>();
  let failed = 0;
  let ran = 0;
  // Ten at a time, so one slow site cannot hold up the rest. Checks not reached
  // inside the budget stay unclaimed and run on the next tick.
  for (let i = 0; i < due.length; i += 10) {
    if (clock() - startedAt > WATCH_PROBE_BUDGET_MS) break;
    // allSettled: one check whose sample can't be saved must not stop the
    // other checks or the failing-release judgement (and rollback) below.
    await Promise.allSettled(due.slice(i, i + 10).map(async (check) => {
      const service = services.get(check.serviceId);
      if (!service) return;
      // Claim the run first, so an overlapping run (or a retried cron) never runs the same check twice.
      const claimed = await prisma.watchCheck.updateMany({ where: { id: check.id, lastRunAt: check.lastRunAt }, data: { lastRunAt: now } });
      if (claimed.count !== 1) return;
      ran += 1;
      const key = service.id;
      if (!releaseCache.has(key)) releaseCache.set(key, (await releasesAt(service.organizationId, service.environmentId, service.repositoryFullName, now).catch(() => ({ current: null }))).current);
      const result = await runProbe(deps.probe, check, rulesMap?.get(check.id), now);
      if (!result.ok) failed += 1;
      const at = new Date();
      await prisma.watchSample.create({ data: { organizationId: check.organizationId, serviceId: service.id, checkId: check.id, at, ok: result.ok, statusCode: result.statusCode, latencyMs: result.latencyMs, failure: result.failure, executionId: releaseCache.get(key)?.executionId ?? null } });
      await prisma.watchCheck.update({ where: { id: check.id }, data: { lastOk: result.ok } });
      // Down at any time, not only after a release: open or close the check's outage and tell the workspace.
      await trackOutage(check, service, releaseCache.get(key)?.executionId ?? null, at);
    }));
  }
  // Metric checks query the team's own Prometheus, Datadog or CloudWatch during a canary or the soak window;
  // a service they judged is acted on below even when it has no HTTP check due.
  // Skipped with V19_WATCH_METRICS=off, or when the checks already used most of the run's time (next tick).
  const metricsOn = process.env.V19_WATCH_METRICS !== "off" && clock() - startedAt < WATCH_PROBE_BUDGET_MS + 20_000;
  const metricPass = metricsOn ? await runMetricChecks({ query: deps.metricQuery, clock }, now).catch(() => ({ ran: 0, services: [] as never[] })) : { ran: 0, services: [] as never[] };
  for (const s of metricPass.services) if (!services.has(s.id)) services.set(s.id, s);
  let acted = 0;
  for (const service of services.values()) {
    try { if (await actOnService(service, deps.rollback, new Date())) acted += 1; } catch { /* one service never stops the others */ }
  }
  await closeOrphanOutages(now);
  const pruned = await prisma.watchSample.deleteMany({ where: { at: { lt: new Date(now.getTime() - SAMPLE_RETENTION_DAYS * DAY) } } }).then((r) => r.count, () => 0);
  try { await prisma.watchMetricResult.deleteMany({ where: { at: { lt: new Date(now.getTime() - SAMPLE_RETENTION_DAYS * DAY) } } }); } catch { /* best-effort */ }
  return { ran, failed, acted, pruned, metricsRan: metricPass.ran };
}

/** Notify or roll back a failing release once, inside its window. Returns true when it acted. */
export async function actOnService(service: ServiceRow, rollback: Rollback, now: Date): Promise<boolean> {
  const h = await serviceHealth(service, now);
  const release = h.release;
  const already = release ? Boolean(await prisma.watchTrigger.findUnique({ where: { serviceId_executionId: { serviceId: service.id, executionId: release.executionId } }, select: { id: true } })) : false;
  const decision = triggerDecision({ verdict: h.health.verdict, mode: service.rollbackMode as RollbackMode, windowMinutes: service.windowMinutes, liveSince: release?.liveSince ?? null, alreadyActed: already, now });
  if (decision.action === "none" || !release) return false;
  // Claim the release first: the unique key makes a second run (or a retried cron) a no-op.
  const trigger = await prisma.watchTrigger.create({ data: { organizationId: service.organizationId, serviceId: service.id, executionId: release.executionId, action: decision.action, outcome: "notified", reasons: h.health.reasons } }).catch(() => null);
  if (!trigger) return false;
  let outcome: TriggerOutcome = "notified", detail: string | null = null, rollbackExecutionId: string | null = null, leaves: string | null = null;
  if (decision.action === "rollback") {
    if (!h.previous) outcome = "no_earlier_release";
    else if (!service.rollbackUserId) outcome = "actor_unavailable";
    else {
      const r = await rollback({ organizationId: service.organizationId, userId: service.rollbackUserId, executionId: h.previous.executionId, idempotencyKey: `v19-watch-${trigger.id}` }).catch(() => ({ outcome: "rollback_refused" as const, detail: "rollback_unavailable", rollbackExecutionId: null }));
      outcome = r.outcome; detail = r.detail ?? ("note" in r ? r.note ?? null : null); rollbackExecutionId = r.rollbackExecutionId; leaves = "note" in r ? r.note ?? null : null;
    }
    await prisma.watchTrigger.update({ where: { id: trigger.id }, data: { outcome, detail, rollbackExecutionId } }).catch(() => undefined);
  }
  const commit = (release.commitSha ?? "").slice(0, 12);
  await audit(service.organizationId, null, "watch.release_failing", "deployment_execution", release.executionId,
    `V19 Watch: ${service.name} is failing after ${service.repositoryFullName}@${commit || "unknown"} went live. ${h.health.reasons.join(" ")} ${outcome === "notified" ? "" : `Rollback: ${outcome.replace(/_/g, " ")}.`}${leaves ? ` ${leaves}` : ""}`.trim(),
    { serviceId: service.id, outcome, rollbackExecutionId });
  try {
    await dispatchWebhookEvent({ organizationId: service.organizationId, eventKind: "deployment.watch_failing", fireImmediately: true, data: {
      deploymentExecutionId: release.executionId, environmentId: service.environmentId, repositoryFullName: service.repositoryFullName, commitSha: release.commitSha,
      serviceId: service.id, service: service.name, reasons: h.health.reasons, action: decision.action, outcome, rollbackExecutionId, rollbackLeaves: leaves,
    } });
  } catch { /* best-effort */ }
  return true;
}

// ---------- cockpit ----------

export async function watchOverview(organizationId: string, now = new Date()) {
  const [services, checks, pages, triggers, environments, hostingApps] = await Promise.all([
    prisma.watchService.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: MAX_SERVICES }),
    prisma.watchCheck.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: MAX_SERVICES * MAX_CHECKS_PER_SERVICE }),
    prisma.watchStatusPage.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: 20 }),
    prisma.watchTrigger.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: 20 }),
    prisma.environment.findMany({ where: { organizationId }, select: { id: true, name: true, slug: true, tier: true }, orderBy: { name: "asc" }, take: 100 }),
    prisma.hostingApp.findMany({ where: { organizationId }, select: { id: true, name: true, repositoryFullName: true }, orderBy: { name: "asc" }, take: 100 }),
  ]);
  const envName = new Map(environments.map((e) => [e.id, e.name]));
  const userIds = [...new Set(services.map((s) => s.rollbackUserId).filter((x): x is string => Boolean(x)))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }) : [];
  const userName = new Map(users.map((u) => [u.id, u.name || u.email]));
  const recentByCheck = await recentRuns(checks.map((c) => c.id), now);
  const ruleRows = await readRules(checks.map((c) => c.id));
  const outage = await outageOverview(organizationId, now);
  const openByCheck = new Map((outage?.outages ?? []).filter((o) => !o.resolvedAt).map((o) => [o.checkId, o]));
  const metricChecks = await metricChecksOverview(organizationId).catch(() => null);
  const rows = await Promise.all(services.map(async (s) => {
    const h = await serviceHealth(s, now);
    const releases = await perReleaseHistory(s.id);
    const current = h.release ? triggers.find((t) => t.serviceId === s.id && t.executionId === h.release!.executionId) ?? await prisma.watchTrigger.findUnique({ where: { serviceId_executionId: { serviceId: s.id, executionId: h.release.executionId } }, select: { outcome: true, serviceId: true, executionId: true } }) : null;
    return {
      id: s.id, name: s.name, environmentId: s.environmentId, environmentName: envName.get(s.environmentId) ?? "Removed environment", repositoryFullName: s.repositoryFullName,
      hostingAppId: s.hostingAppId, rollbackMode: s.rollbackMode, windowMinutes: s.windowMinutes, alertsMutedUntil: outage?.mutedUntil[s.id] ?? null, rollbackBy: s.rollbackUserId ? (userName.get(s.rollbackUserId) ?? "a former member") : null,
      signal: signalOf(s, h, now),
      previous: h.previous ? { commitSha: h.previous.commitSha, liveSince: h.previous.liveSince } : null,
      currentOutcome: (current?.outcome ?? null) as TriggerOutcome | null,
      checks: checks.filter((c) => c.serviceId === s.id).map((c) => ({ id: c.id, name: c.name, url: c.url, method: c.method, expectStatusMin: c.expectStatusMin, expectStatusMax: c.expectStatusMax, mustContain: c.mustContain, timeoutMs: c.timeoutMs, intervalMinutes: c.intervalMinutes, enabled: c.enabled, lastRunAt: c.lastRunAt, lastOk: c.lastOk, recent: recentByCheck.get(c.id) ?? [], downSince: openByCheck.get(c.id)?.startedAt ?? null, uptime30d: outage?.uptime[c.id] ?? null, ...checkRulesView(ruleRows, c.id, now) })),
      releases,
      metricChecks: metricChecks ? metricChecks.filter((m) => m.serviceId === s.id) : null,
    };
  }));
  return {
    services: rows,
    statusPages: pages.map((p) => ({ id: p.id, slug: p.slug, title: p.title, serviceIds: p.serviceIds, published: p.published })),
    triggers: triggers.map((t) => ({ id: t.id, serviceId: t.serviceId, serviceName: services.find((s) => s.id === t.serviceId)?.name ?? "Removed service", executionId: t.executionId, action: t.action, outcome: t.outcome, detail: t.detail, rollbackExecutionId: t.rollbackExecutionId, reasons: Array.isArray(t.reasons) ? (t.reasons as string[]) : [], createdAt: t.createdAt })),
    environments,
    hostingApps,
    // Null when outages and alerts could not be read: the board says so rather than showing "no outages".
    alerts: outage?.alerts ?? null,
    outages: !outage ? null : outage.outages.slice(0, 20).map((o) => ({ ...o, serviceName: services.find((s) => s.id === o.serviceId)?.name ?? "Removed service" })),
    readAt: now,
  };
}

/** The last 24 runs of each check in the past day, oldest first, for the run strip on the board. */
async function recentRuns(checkIds: readonly string[], now: Date) {
  const out = new Map<string, Array<{ at: Date; ok: boolean; latencyMs: number | null; failure: string | null; statusCode: number | null }>>();
  await Promise.all(checkIds.map(async (id) => {
    const rows = await prisma.watchSample.findMany({ where: { checkId: id, at: { gte: new Date(now.getTime() - DAY) } }, orderBy: { at: "desc" }, take: 24, select: { at: true, ok: true, latencyMs: true, failure: true, statusCode: true } });
    out.set(id, rows.reverse());
  }));
  return out;
}

/** Per release: how many runs, how many failed, p95, for the last five releases with check runs. */
export async function perReleaseHistory(serviceId: string, since = new Date(Date.now() - 30 * DAY)) {
  const rows = await prisma.watchSample.groupBy({ by: ["executionId"], where: { serviceId, at: { gte: since }, executionId: { not: null } }, _count: { _all: true }, _min: { at: true }, _max: { at: true }, orderBy: { _max: { at: "desc" } }, take: 5 });
  const ids = rows.map((r) => r.executionId!).filter(Boolean);
  const [failed, executions, latencies] = await Promise.all([
    prisma.watchSample.groupBy({ by: ["executionId"], where: { serviceId, executionId: { in: ids }, ok: false, at: { gte: since } }, _count: { _all: true } }),
    prisma.deploymentExecution.findMany({ where: { id: { in: ids } }, select: { id: true, sourceCommitSha: true, completedAt: true } }),
    Promise.all(ids.map((id) => prisma.watchSample.findMany({ where: { serviceId, executionId: id, ok: true, latencyMs: { not: null }, at: { gte: since } }, select: { latencyMs: true }, orderBy: { at: "desc" }, take: 500 }))),
  ]);
  return rows.map((r, i) => {
    const e = executions.find((x) => x.id === r.executionId);
    return { executionId: r.executionId!, commitSha: e?.sourceCommitSha ?? null, liveSince: e?.completedAt ?? r._min.at, runs: r._count._all, failed: failed.find((f) => f.executionId === r.executionId)?._count._all ?? 0, p95Ms: p95(latencies[i]!.map((l) => l.latencyMs!)) };
  });
}

export type WatchError = "invalid_payload" | "not_found" | "too_many" | "environment_not_found" | "hosting_app_not_found" | "slug_taken" | "rollback_owner_required" | string;

export async function saveService(ctx: Ctx & { canDeploy: boolean }, id: string | null, raw: Record<string, unknown>): Promise<{ ok: true; id: string } | { ok: false; error: WatchError }> {
  const v = validateService(raw);
  if (!v.ok) return v;
  const env = await prisma.environment.findFirst({ where: { id: v.value.environmentId, organizationId: ctx.organizationId }, select: { id: true, name: true } });
  if (!env) return { ok: false, error: "environment_not_found" };
  if (v.value.hostingAppId && !(await prisma.hostingApp.findFirst({ where: { id: v.value.hostingAppId, organizationId: ctx.organizationId }, select: { id: true } }))) return { ok: false, error: "hosting_app_not_found" };
  // Rolling back on its own acts as the person who turned it on: they must be able to deploy now, and are checked again each time.
  if (v.value.rollbackMode === "rollback" && !ctx.canDeploy) return { ok: false, error: "rollback_owner_required" };
  const data = { ...v.value, rollbackUserId: v.value.rollbackMode === "rollback" ? ctx.userId : null };
  if (id) {
    if (!ID_RE.test(id)) return { ok: false, error: "not_found" };
    const updated = await prisma.watchService.updateMany({ where: { id, organizationId: ctx.organizationId }, data });
    if (updated.count !== 1) return { ok: false, error: "not_found" };
    await audit(ctx.organizationId, ctx.userId, "watch.service_updated", "watch_service", id, `Changed V19 Watch for ${v.value.name} in ${env.name}: ${v.value.rollbackMode === "rollback" ? `failing releases roll back within ${v.value.windowMinutes} minutes` : v.value.rollbackMode === "notify" ? "failing releases are announced" : "verdict only"}`, { fields: Object.keys(raw).sort() });
    return { ok: true, id };
  }
  if ((await prisma.watchService.count({ where: { organizationId: ctx.organizationId } })) >= MAX_SERVICES) return { ok: false, error: "too_many" };
  const created = await prisma.watchService.create({ data: { ...data, organizationId: ctx.organizationId, createdByUserId: ctx.userId } });
  await audit(ctx.organizationId, ctx.userId, "watch.service_created", "watch_service", created.id, `Started V19 Watch for ${v.value.name} (${v.value.repositoryFullName} in ${env.name})`, { fields: Object.keys(raw).sort() });
  return { ok: true, id: created.id };
}

export async function deleteService(ctx: Ctx, id: string): Promise<boolean> {
  if (!ID_RE.test(id)) return false;
  const s = await prisma.watchService.findFirst({ where: { id, organizationId: ctx.organizationId }, select: { id: true, name: true } });
  if (!s) return false;
  await prisma.$transaction([
    prisma.watchCheck.deleteMany({ where: { serviceId: id, organizationId: ctx.organizationId } }),
    prisma.watchSample.deleteMany({ where: { serviceId: id, organizationId: ctx.organizationId } }),
    prisma.watchService.delete({ where: { id } }),
  ]);
  try {
    await prisma.watchMetricCheck.deleteMany({ where: { serviceId: id, organizationId: ctx.organizationId } });
    await prisma.watchMetricResult.deleteMany({ where: { serviceId: id, organizationId: ctx.organizationId } });
  } catch { /* best-effort: orphaned metric rows never run (no service) and are pruned after 90 days */ }
  await deleteServiceHeartbeats(ctx.organizationId, id);
  const pages = await prisma.watchStatusPage.findMany({ where: { organizationId: ctx.organizationId, serviceIds: { has: id } } });
  for (const p of pages) await prisma.watchStatusPage.update({ where: { id: p.id }, data: { serviceIds: p.serviceIds.filter((x) => x !== id) } });
  await audit(ctx.organizationId, ctx.userId, "watch.service_deleted", "watch_service", id, `Stopped V19 Watch for ${s.name} and removed its check results`);
  return true;
}

export async function saveCheck(ctx: Ctx, serviceId: string, id: string | null, raw: Record<string, unknown>): Promise<{ ok: true; id: string } | { ok: false; error: WatchError }> {
  if (!ID_RE.test(serviceId)) return { ok: false, error: "not_found" };
  const service = await prisma.watchService.findFirst({ where: { id: serviceId, organizationId: ctx.organizationId }, select: { id: true, name: true } });
  if (!service) return { ok: false, error: "not_found" };
  const v = validateCheck(raw);
  if (!v.ok) return v;
  const r = validateCheckRules(raw, v.value.method, v.value.timeoutMs);
  if (!r.ok) return r;
  const hasRules = Object.values(r.value).some((x) => x !== null) || Boolean(r.headers?.length);
  const enabled = raw.enabled === undefined ? true : raw.enabled === true;
  if (id) {
    if (!ID_RE.test(id)) return { ok: false, error: "not_found" };
    const updated = await prisma.watchCheck.updateMany({ where: { id, serviceId, organizationId: ctx.organizationId }, data: { ...v.value, enabled } });
    if (updated.count !== 1) return { ok: false, error: "not_found" };
    if (!(await storeRules(ctx.organizationId, id, r.value, r.headers, hasRules))) return { ok: false, error: "rules_not_saved" };
    await audit(ctx.organizationId, ctx.userId, "watch.check_updated", "watch_service", serviceId, `Changed the V19 Watch check ${v.value.name} on ${service.name}`, { fields: Object.keys(raw).sort() });
    return { ok: true, id };
  }
  if ((await prisma.watchCheck.count({ where: { serviceId } })) >= MAX_CHECKS_PER_SERVICE) return { ok: false, error: "too_many" };
  const created = await prisma.watchCheck.create({ data: { ...v.value, enabled, organizationId: ctx.organizationId, serviceId } });
  if (!(await storeRules(ctx.organizationId, created.id, r.value, r.headers, hasRules))) {
    await prisma.watchCheck.delete({ where: { id: created.id } }).catch(() => undefined);
    return { ok: false, error: "rules_not_saved" };
  }
  await audit(ctx.organizationId, ctx.userId, "watch.check_created", "watch_service", serviceId, `Added the V19 Watch check ${v.value.name} to ${service.name} (every ${v.value.intervalMinutes} minutes)`, { fields: Object.keys(raw).sort() });
  return { ok: true, id: created.id };
}

/** What the board shows of a check's deeper rules: the values (never header values), one summary line and the certificate. */
function checkRulesView(rows: Map<string, StoredRules> | null, checkId: string, now: Date) {
  if (!rows) return { rules: null, rulesSummary: null, headerNames: [] as string[], certDaysLeft: null as number | null, rulesKnown: false };
  const stored = rows.get(checkId);
  const rules = rulesOf(stored);
  return { rules, rulesSummary: rulesSummary(rules, stored?.headerNames ?? []), headerNames: stored?.headerNames ?? [], certDaysLeft: certDaysLeft(stored?.certExpiresAt, now), rulesKnown: true };
}

/** Saves the deeper rules. A check without any is left without a row, so saving works before the migration. */
async function storeRules(organizationId: string, checkId: string, rules: typeof NO_RULES, headers: Parameters<typeof saveRules>[3], hasRules: boolean): Promise<boolean> {
  try { await saveRules(organizationId, checkId, rules, headers); return true; }
  catch (e) { return !hasRules && (e as { code?: string })?.code === "P2021"; }
}

export async function deleteCheck(ctx: Ctx, serviceId: string, id: string): Promise<boolean> {
  if (!ID_RE.test(id) || !ID_RE.test(serviceId)) return false;
  const c = await prisma.watchCheck.findFirst({ where: { id, serviceId, organizationId: ctx.organizationId }, select: { name: true } });
  if (!c) return false;
  await prisma.watchCheck.delete({ where: { id } });
  await prisma.watchCheckRule.deleteMany({ where: { checkId: id } }).catch(() => undefined);
  await audit(ctx.organizationId, ctx.userId, "watch.check_deleted", "watch_service", serviceId, `Removed the V19 Watch check ${c.name}`);
  return true;
}

export async function saveStatusPage(ctx: Ctx, id: string | null, raw: Record<string, unknown>): Promise<{ ok: true; id: string; slug: string } | { ok: false; error: WatchError }> {
  const own = (await prisma.watchService.findMany({ where: { organizationId: ctx.organizationId }, select: { id: true } })).map((s) => s.id);
  const v = validateStatusPage(raw, own);
  if (!v.ok) return v;
  const taken = await prisma.watchStatusPage.findUnique({ where: { slug: v.value.slug }, select: { id: true } });
  if (taken && taken.id !== id) return { ok: false, error: "slug_taken" };
  if (id) {
    if (!ID_RE.test(id)) return { ok: false, error: "not_found" };
    const updated = await prisma.watchStatusPage.updateMany({ where: { id, organizationId: ctx.organizationId }, data: v.value });
    if (updated.count !== 1) return { ok: false, error: "not_found" };
    await audit(ctx.organizationId, ctx.userId, "watch.status_page_updated", "watch_status_page", id, `${v.value.published ? "Published" : "Saved unpublished"} the status page /watch/${v.value.slug}`, { fields: Object.keys(raw).sort() });
    return { ok: true, id, slug: v.value.slug };
  }
  if ((await prisma.watchStatusPage.count({ where: { organizationId: ctx.organizationId } })) >= 20) return { ok: false, error: "too_many" };
  const created = await prisma.watchStatusPage.create({ data: { ...v.value, organizationId: ctx.organizationId } });
  await audit(ctx.organizationId, ctx.userId, "watch.status_page_created", "watch_status_page", created.id, `Made the status page /watch/${v.value.slug}${v.value.published ? " (published)" : ""}`, { fields: Object.keys(raw).sort() });
  return { ok: true, id: created.id, slug: v.value.slug };
}

export async function deleteStatusPage(ctx: Ctx, id: string): Promise<boolean> {
  if (!ID_RE.test(id)) return false;
  const p = await prisma.watchStatusPage.findFirst({ where: { id, organizationId: ctx.organizationId }, select: { slug: true } });
  if (!p) return false;
  await prisma.watchStatusPage.delete({ where: { id } });
  try { await prisma.watchPageIncident.deleteMany({ where: { pageId: id, organizationId: ctx.organizationId } }); await prisma.watchPageSubscriber.deleteMany({ where: { pageId: id, organizationId: ctx.organizationId } }); } catch { /* table may be missing before the migration */ }
  await audit(ctx.organizationId, ctx.userId, "watch.status_page_deleted", "watch_status_page", id, `Removed the status page /watch/${p.slug}`);
  return true;
}

// ---------- acting by hand: run a check now, roll back now ----------

export type RunNowResult = { ok: true; result: { ok: boolean; statusCode: number | null; latencyMs: number | null; failure: string | null; at: Date } } | { ok: false; error: "not_found" | "ran_recently" | "rules_unreadable" };

/**
 * Run one check right away and record the result like a scheduled run, tied to the live release. It never rolls
 * back by itself: the scheduled run judges the release within five minutes, by the same rules as always.
 */
export async function runCheckNow(ctx: Ctx, checkId: string, probe: Prober, now = new Date()): Promise<RunNowResult> {
  if (!ID_RE.test(checkId)) return { ok: false, error: "not_found" };
  const check = await prisma.watchCheck.findFirst({ where: { id: checkId, organizationId: ctx.organizationId } });
  if (!check) return { ok: false, error: "not_found" };
  if (!canRunNow(check.lastRunAt, now)) return { ok: false, error: "ran_recently" };
  const rulesMap = await readRules([check.id]);
  if (!rulesMap) return { ok: false, error: "rules_unreadable" };
  // Claim it like the scheduled run does, so two clicks (or a click and the cron) never run it twice at once.
  const claimed = await prisma.watchCheck.updateMany({ where: { id: check.id, lastRunAt: check.lastRunAt }, data: { lastRunAt: now } });
  if (claimed.count !== 1) return { ok: false, error: "ran_recently" };
  const service = await prisma.watchService.findFirst({ where: { id: check.serviceId, organizationId: ctx.organizationId } });
  if (!service) return { ok: false, error: "not_found" };
  const live = (await releasesAt(service.organizationId, service.environmentId, service.repositoryFullName, now).catch(() => ({ current: null }))).current;
  const result = await runProbe(probe, check, rulesMap.get(check.id), now);
  const at = new Date();
  await prisma.watchSample.create({ data: { organizationId: check.organizationId, serviceId: service.id, checkId: check.id, at, ok: result.ok, statusCode: result.statusCode, latencyMs: result.latencyMs, failure: result.failure, executionId: live?.executionId ?? null } });
  await prisma.watchCheck.update({ where: { id: check.id }, data: { lastOk: result.ok } });
  await trackOutage(check, service, live?.executionId ?? null, at);
  await audit(ctx.organizationId, ctx.userId, "watch.check_run_now", "watch_service", service.id, `Ran the V19 Watch check ${check.name} on ${service.name} by hand: ${result.ok ? "passed" : "failed"}`);
  return { ok: true, result: { ...result, at } };
}

export type RollBackNowResult = { ok: true; outcome: TriggerOutcome; detail: string | null; rollbackExecutionId: string | null } | { ok: false; error: "not_found" | "no_release" | "no_earlier_release" | "already_rolling_back" };

/**
 * A person rolls the live release back from the board: the same governed rollback as Watch's own, acting as that
 * person (their deploy rights are checked again; approvals, change tickets and freezes still apply). Recorded on the
 * release's trigger, so Watch never starts a second rollback for the same release.
 */
export async function rollBackNow(ctx: Ctx, serviceId: string, rollback: Rollback, now = new Date()): Promise<RollBackNowResult> {
  if (!ID_RE.test(serviceId)) return { ok: false, error: "not_found" };
  const service = await prisma.watchService.findFirst({ where: { id: serviceId, organizationId: ctx.organizationId } });
  if (!service) return { ok: false, error: "not_found" };
  const h = await serviceHealth(service, now);
  if (!h.release) return { ok: false, error: "no_release" };
  if (!h.previous) return { ok: false, error: "no_earlier_release" };
  const key = { serviceId_executionId: { serviceId: service.id, executionId: h.release.executionId } };
  const existing = await prisma.watchTrigger.findUnique({ where: key });
  if (existing && (existing.outcome === "rollback_started" || existing.outcome === "rollback_waiting_approval")) return { ok: false, error: "already_rolling_back" };
  const trigger = existing
    ? await prisma.watchTrigger.update({ where: { id: existing.id }, data: { action: "manual_rollback" } })
    : await prisma.watchTrigger.create({ data: { organizationId: service.organizationId, serviceId: service.id, executionId: h.release.executionId, action: "manual_rollback", outcome: "notified", reasons: h.health.reasons } }).catch(() => null);
  if (!trigger) return { ok: false, error: "already_rolling_back" };
  const r = await rollback({ organizationId: service.organizationId, userId: ctx.userId, executionId: h.previous.executionId, idempotencyKey: `v19-watch-manual-${trigger.id}` }).catch(() => ({ outcome: "rollback_refused" as const, detail: "rollback_unavailable", rollbackExecutionId: null, note: null }));
  await prisma.watchTrigger.update({ where: { id: trigger.id }, data: { outcome: r.outcome, detail: r.detail ?? r.note ?? null, rollbackExecutionId: r.rollbackExecutionId } }).catch(() => undefined);
  const commit = (h.release.commitSha ?? "").slice(0, 12);
  await audit(service.organizationId, ctx.userId, "watch.rollback_by_hand", "deployment_execution", h.release.executionId,
    `Rolled ${service.name} back from ${service.repositoryFullName}@${commit || "unknown"} from V19 Watch: ${r.outcome.replace(/_/g, " ")}.${r.note ? ` ${r.note}` : ""}`, { serviceId: service.id, outcome: r.outcome, rollbackExecutionId: r.rollbackExecutionId });
  return { ok: true, outcome: r.outcome, detail: r.detail ?? r.note ?? null, rollbackExecutionId: r.rollbackExecutionId };
}
