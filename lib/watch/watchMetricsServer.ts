import "server-only";
/**
 * V19 Watch metric checks, IO boundary: composes metricVerification.ts (pure) with Prisma and the workspace's own
 * release-signal connections (Prometheus or Grafana, Datadog, Amazon CloudWatch; log counts from Datadog Logs and
 * CloudWatch Logs Insights). Read-only towards the provider.
 * The Watch cron runs each enabled check at most every five minutes, and only while a V19 Hosting canary of the service
 * is running or its live release is inside the service's soak window. Results are kept per release or canary; Watch's
 * verdict (and so its rollback mode) and the canary's automatic rollback read them. Unreadable is recorded as unknown.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { canaryStatsOf } from "@/lib/hosting/hostingCanary";
import { DatadogReadClient, type DatadogSite } from "@/lib/integrations/datadog/datadogReadClient";
import { PrometheusReadClient } from "@/lib/integrations/prometheus/prometheusReadClient";
import { NewRelicReadClient } from "@/lib/integrations/newrelic/newRelicReadClient";
import { DynatraceReadClient } from "@/lib/integrations/dynatrace/dynatraceReadClient";
import { readCloudWatchLogCounts, readCloudWatchMetric } from "@/lib/integrations/cloudalarms/cloudAlarmsReadClient";
import { loadSignalConnection } from "@/lib/integrations/signals/signalConnection";
import {
  canaryMetricProblem, compareMetric, hostingMinuteSeries, HOSTING_CHECK_PRESETS, type HostingQuery, LOG_INGEST_LAG_MINUTES, compareWindows, latestPerCheck, measuredWindows, MAX_METRIC_CHECKS_PER_SERVICE, METRIC_CONNECTION, metricCheckDue, metricErrorCode, minuteCounts, parseLogsInsightsCheck, parseNrqlCheck, unreadableMetric, validateMetricCheck,
  type MetricComparison, type MetricProvider, type MetricSubject, type MetricVerdict, type TimeWindow,
} from "@/lib/watch/metricVerification";
import type { MetricLine } from "@/lib/watch/watchKernel";

type Ctx = { organizationId: string; userId: string };
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Where a V19 Hosting check reads its traffic: the service's own Hosting app in the service's environment. */
export type HostingScope = { appId: string; environmentId: string };
export type MetricQuery = (input: { organizationId: string; provider: MetricProvider; query: string; from: Date; to: Date; now: Date; hosting?: HostingScope | null }) => Promise<number[]>;

/**
 * A V19 Hosting check's series: the per-minute samples the server agent records for every slot serving the app in that
 * environment. No outside connection: V19 serves the traffic itself. A canary's slot carries both versions, so this
 * judges the whole app during a gradual rollout, never the canary alone.
 */
export async function readHostingSeries(organizationId: string, scope: HostingScope | null | undefined, query: HostingQuery, from: Date, to: Date): Promise<number[]> {
  if (!scope) throw new Error("hosting_app_not_linked");
  const targets = await prisma.hostingTarget.findMany({ where: { organizationId, appId: scope.appId, environmentId: scope.environmentId }, select: { serverId: true, slot: true } });
  if (!targets.length || to <= from) return [];
  const samples = await prisma.hostingSlotSample.findMany({ where: { organizationId, OR: targets, at: { gt: from, lte: to } }, select: { at: true, requests: true, status5xx: true, p95Ms: true }, take: 20_000 });
  return hostingMinuteSeries(samples, query);
}

/** Run one query through the workspace's connection for that provider (V19 Hosting reads V19's own records). */
export const queryMetricSeries: MetricQuery = async ({ organizationId, provider, query, from, to, now, hosting }) => {
  if (provider === "v19_hosting") return readHostingSeries(organizationId, hosting, query as HostingQuery, from, to);
  const connection = METRIC_CONNECTION[provider];
  if (!connection) throw new Error("metric_provider_not_connected");
  const c = await loadSignalConnection(organizationId, connection).catch(() => { throw new Error("metric_provider_not_connected"); });
  // Logs arrive late: the last LOG_INGEST_LAG_MINUTES before now are left out, or they would look like fewer errors.
  const counted = { from, to: new Date(Math.min(to.getTime(), now.getTime() - LOG_INGEST_LAG_MINUTES * 60_000)) };
  if (provider === "datadog_logs") return minuteCounts(await new DatadogReadClient(c.settings.site as DatadogSite, c.secret.apiKey, c.secret.appKey).countLogs(query, from, to), counted);
  if (provider === "aws_cloudwatch_logs") {
    const parsed = parseLogsInsightsCheck(query);
    if (!parsed) throw new Error("cloudwatch_query_invalid");
    return minuteCounts(await readCloudWatchLogCounts({ organizationId, region: c.settings.region, roleArn: c.settings.roleArn, ...parsed, from, to, now }), counted);
  }
  if (provider === "prometheus") return new PrometheusReadClient(c.settings.baseUrl, { token: c.secret.token, user: c.settings.user }).queryRange(query, from, to);
  if (provider === "newrelic") {
    const parsed = parseNrqlCheck(query);
    if (!parsed) throw new Error("newrelic_query_invalid");
    return new NewRelicReadClient(c.secret.apiKey, c.settings.region === "eu" ? "eu" : "us").nrqlSeries(parsed.accountId, parsed.nrql, from, to);
  }
  if (provider === "dynatrace") return new DynatraceReadClient(c.settings.baseUrl, c.secret.token).metricSeries(query, from, to);
  if (provider === "datadog") return new DatadogReadClient(c.settings.site as DatadogSite, c.secret.apiKey, c.secret.appKey).querySeries(query, from, to);
  return readCloudWatchMetric({ organizationId, region: c.settings.region, roleArn: c.settings.roleArn, query, from, to, now });
};

type Subject = { kind: MetricSubject; changedAt: Date; executionId: string | null; canaryRolloutId: string | null };
type ServiceRow = { id: string; organizationId: string; environmentId: string; repositoryFullName: string; hostingAppId: string | null; windowMinutes: number };

/** What the service's metric checks judge right now: a running canary first, else a release inside its soak window. */
async function subjectOf(service: ServiceRow, now: Date): Promise<Subject | null> {
  if (service.hostingAppId) {
    const canary = await prisma.hostingRollout.findFirst({
      where: { organizationId: service.organizationId, appId: service.hostingAppId, environmentId: service.environmentId, kind: "release", status: "healthy", canaryState: "running", canaryStepAt: { not: null } },
      orderBy: { createdAt: "desc" }, select: { id: true, canaryStats: true, canaryStepAt: true },
    });
    if (canary) {
      const first = canaryStatsOf(canary.canaryStats).minutes[0]?.at;
      const startedAt = first && !Number.isNaN(Date.parse(first)) ? new Date(Date.parse(first) - 60_000) : canary.canaryStepAt!;
      return { kind: "canary", changedAt: startedAt, executionId: null, canaryRolloutId: canary.id };
    }
  }
  const release = await prisma.deploymentExecution.findFirst({
    where: { organizationId: service.organizationId, environmentId: service.environmentId, repositoryFullName: service.repositoryFullName, status: "completed", conclusion: "success", completedAt: { not: null, lte: now } },
    orderBy: { completedAt: "desc" }, select: { id: true, completedAt: true },
  });
  if (!release?.completedAt || now.getTime() - release.completedAt.getTime() > service.windowMinutes * 60_000) return null;
  return { kind: "release", changedAt: release.completedAt, executionId: release.id, canaryRolloutId: null };
}

/** Compare one metric check for one subject. Never throws: an unreadable metric is an unknown comparison. */
export async function compareCheck(check: { name: string; provider: string; query: string; direction: string; warnPercent: number; failPercent: number; minChange: number }, organizationId: string, subject: Pick<Subject, "kind" | "changedAt">, query: MetricQuery, now: Date, hosting: HostingScope | null = null): Promise<(MetricComparison & { windows: { current: TimeWindow; baseline: TimeWindow } }) | null> {
  const asked = compareWindows(now, subject.changedAt);
  if (!asked) return null;
  // The windows this comparison measured, kept with the result so the release evidence pack can say what was compared.
  const windows = measuredWindows(check.provider, asked, now);
  const v = validateMetricCheck(check as unknown as Record<string, unknown>);
  if (!v.ok) return { ...unreadableMetric(check.name, "metric_check_invalid"), windows };
  try {
    const [current, baseline] = await Promise.all([
      query({ organizationId, provider: v.value.provider, query: v.value.query, ...asked.current, now, hosting }),
      query({ organizationId, provider: v.value.provider, query: v.value.query, ...asked.baseline, now, hosting }),
    ]);
    return { ...compareMetric(v.value, current, baseline, subject.kind), windows };
  } catch (err) {
    return { ...unreadableMetric(check.name, metricErrorCode(err)), windows };
  }
}

const missingColumn = (err: unknown) => { const code = (err as { code?: string } | null)?.code; return code === "P2021" || code === "P2022"; };

/**
 * Save one comparison with what it compared (check name, provider, query, direction, both windows). Until the
 * migration that adds those columns is applied the row is saved without them, so metric checks keep working.
 */
export async function saveMetricResult(base: { organizationId: string; serviceId: string; checkId: string; executionId: string | null; canaryRolloutId: string | null; at: Date; verdict: string; current: number | null; baseline: number | null; changePercent: number | null; reason: string }, compared: { checkName: string; provider: string; query: string; direction: string; windows: { current: TimeWindow; baseline: TimeWindow } }): Promise<void> {
  const data = { ...base, reason: base.reason.slice(0, 1000) };
  try {
    await prisma.watchMetricResult.create({ data: {
      ...data, checkName: compared.checkName.slice(0, 200), provider: compared.provider, query: compared.query.slice(0, 4000), direction: compared.direction,
      currentFrom: compared.windows.current.from, currentTo: compared.windows.current.to, baselineFrom: compared.windows.baseline.from, baselineTo: compared.windows.baseline.to,
    } });
  } catch (err) {
    if (!missingColumn(err)) throw err;
    await prisma.watchMetricResult.create({ data });
  }
}

/** Stop starting new metric queries after this long, leaving the rest of the Watch run its time. */
export const METRIC_BUDGET_MS = 45_000;

/** The Watch cron's metric pass. Returns the services judged, so the cron can act on them (notify or roll back). */
export async function runMetricChecks(deps: { query?: MetricQuery; clock?: () => number } = {}, now = new Date()) {
  const query = deps.query ?? queryMetricSeries;
  const clock = deps.clock ?? Date.now;
  const startedAt = clock();
  const candidates = await prisma.watchMetricCheck.findMany({ where: { enabled: true, OR: [{ lastRunAt: null }, { lastRunAt: { lte: new Date(now.getTime() - 4 * 60_000) } }] }, orderBy: { lastRunAt: { sort: "asc", nulls: "first" } }, take: 200 });
  const due = candidates.filter((c) => metricCheckDue(c, now));
  const services = due.length ? await prisma.watchService.findMany({ where: { id: { in: [...new Set(due.map((c) => c.serviceId))] } } }) : [];
  const judged: typeof services = [];
  let ran = 0;
  for (const service of services) {
    if (clock() - startedAt > METRIC_BUDGET_MS) break;
    try {
      const subject = await subjectOf(service, now);
      if (!subject) continue;
      const checks = due.filter((c) => c.serviceId === service.id);
      const outcomes = await Promise.allSettled(checks.map(async (check) => {
        // Claim the run first, so an overlapping run (or a retried cron) never queries twice.
        const claimed = await prisma.watchMetricCheck.updateMany({ where: { id: check.id, lastRunAt: check.lastRunAt }, data: { lastRunAt: now } });
        if (claimed.count !== 1) return false;
        const hosting = service.hostingAppId ? { appId: service.hostingAppId, environmentId: service.environmentId } : null;
        const result = await compareCheck(check, service.organizationId, subject, query, now, hosting);
        if (!result) return false;
        await saveMetricResult({
          organizationId: service.organizationId, serviceId: service.id, checkId: check.id, executionId: subject.executionId, canaryRolloutId: subject.canaryRolloutId,
          at: now, verdict: result.verdict, current: result.current, baseline: result.baseline, changePercent: result.changePercent, reason: result.reason,
        }, { checkName: check.name, provider: check.provider, query: check.query, direction: check.direction, windows: result.windows });
        await prisma.watchMetricCheck.update({ where: { id: check.id }, data: { lastVerdict: result.verdict } });
        if (result.verdict === "failing" && check.lastVerdict !== "failing") {
          await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: service.organizationId, kind: "watch.metric_failing", subjectKind: "watch_service", subjectId: service.id, summary: `V19 Watch: ${result.reason}`, actorUserId: null, outcome: "error", detailJson: { checkId: check.id, subject: subject.kind, executionId: subject.executionId, canaryRolloutId: subject.canaryRolloutId, current: result.current, baseline: result.baseline } }).catch(() => undefined);
        }
        return true;
      }));
      const count = outcomes.filter((o) => o.status === "fulfilled" && o.value).length;
      ran += count;
      if (count > 0 && subject.kind === "release") judged.push(service);
    } catch { /* one service never stops the others */ }
  }
  return { ran, services: judged };
}

type ResultRow = { checkId: string; verdict: string; reason: string; at: Date };
const asLine = (names: Map<string, string>) => (r: ResultRow): MetricLine & { checkId: string; at: Date } => ({ checkId: r.checkId, name: names.get(r.checkId) ?? "Metric", verdict: r.verdict as MetricVerdict, reason: r.reason, at: r.at });

/** The newest result of each metric check of the service for one release. Best-effort: unreadable gives none. */
export async function releaseMetricLines(serviceId: string, executionId: string): Promise<MetricLine[]> {
  try {
    const [checks, results] = await Promise.all([
      prisma.watchMetricCheck.findMany({ where: { serviceId }, select: { id: true, name: true }, take: MAX_METRIC_CHECKS_PER_SERVICE * 2 }),
      prisma.watchMetricResult.findMany({ where: { serviceId, executionId }, orderBy: { at: "desc" }, take: 100, select: { checkId: true, verdict: true, reason: true, at: true } }),
    ]);
    const names = new Map(checks.map((c) => [c.id, c.name]));
    return latestPerCheck(results, checks.map((c) => c.id)).map(asLine(names)).map(({ name, verdict, reason }) => ({ name, verdict, reason }));
  } catch {
    return [];
  }
}

/**
 * Why the running canary should roll back because of a metric, or null. Reads only results recorded for this canary;
 * an unreadable read is null (the canary's own traffic comparison still applies).
 */
export async function canaryMetricRollbackReason(rolloutId: string): Promise<string | null> {
  try {
    const results = await prisma.watchMetricResult.findMany({ where: { canaryRolloutId: rolloutId }, orderBy: { at: "desc" }, take: 50, select: { checkId: true, verdict: true, reason: true, at: true } });
    if (!results.length) return null;
    const checkIds = (await prisma.watchMetricCheck.findMany({ where: { id: { in: [...new Set(results.map((r) => r.checkId))] }, enabled: true }, select: { id: true } })).map((c) => c.id);
    return canaryMetricProblem(latestPerCheck(results, checkIds) as Array<{ verdict: MetricVerdict; reason: string }>);
  } catch {
    return null;
  }
}

// ---------- cockpit ----------

export async function metricChecksOverview(organizationId: string) {
  const checks = await prisma.watchMetricCheck.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }, take: 50 * MAX_METRIC_CHECKS_PER_SERVICE });
  const results = checks.length ? await prisma.watchMetricResult.findMany({ where: { organizationId, checkId: { in: checks.map((c) => c.id) }, at: { gte: new Date(Date.now() - 7 * 86_400_000) } }, orderBy: { at: "desc" }, take: 500, select: { checkId: true, verdict: true, reason: true, at: true, executionId: true, canaryRolloutId: true } }) : [];
  return checks.map((c) => {
    const last = results.find((r) => r.checkId === c.id) ?? null;
    return {
      id: c.id, serviceId: c.serviceId, name: c.name, provider: c.provider, query: c.query, direction: c.direction, warnPercent: c.warnPercent, failPercent: c.failPercent, minChange: c.minChange, enabled: c.enabled, lastRunAt: c.lastRunAt,
      last: last ? { verdict: last.verdict, reason: last.reason, at: last.at, subject: last.canaryRolloutId ? "canary" : "release" } : null,
    };
  });
}

async function audit(ctx: Ctx, kind: string, serviceId: string, summary: string, detailJson?: Record<string, unknown>) {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind, subjectKind: "watch_service", subjectId: serviceId, summary, actorUserId: ctx.userId, ...(detailJson ? { detailJson } : {}) }); } catch { /* best-effort */ }
}

export async function saveMetricCheck(ctx: Ctx, serviceId: string, id: string | null, raw: Record<string, unknown>): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (!ID_RE.test(serviceId)) return { ok: false, error: "not_found" };
  const service = await prisma.watchService.findFirst({ where: { id: serviceId, organizationId: ctx.organizationId }, select: { id: true, name: true, hostingAppId: true } });
  if (!service) return { ok: false, error: "not_found" };
  const v = validateMetricCheck(raw);
  if (!v.ok) return v;
  if (v.value.provider === "v19_hosting" && !service.hostingAppId) return { ok: false, error: "hosting_app_not_linked" };
  const enabled = raw.enabled === undefined ? true : raw.enabled === true;
  const detail = { provider: v.value.provider, direction: v.value.direction, warnPercent: v.value.warnPercent, failPercent: v.value.failPercent, minChange: v.value.minChange, enabled };
  if (id) {
    if (!ID_RE.test(id)) return { ok: false, error: "not_found" };
    const updated = await prisma.watchMetricCheck.updateMany({ where: { id, serviceId, organizationId: ctx.organizationId }, data: { ...v.value, enabled, lastVerdict: null } });
    if (updated.count !== 1) return { ok: false, error: "not_found" };
    await audit(ctx, "watch.metric_check_updated", serviceId, `Changed the V19 Watch metric check ${v.value.name} on ${service.name}`, detail);
    return { ok: true, id };
  }
  if ((await prisma.watchMetricCheck.count({ where: { serviceId } })) >= MAX_METRIC_CHECKS_PER_SERVICE) return { ok: false, error: "too_many_metrics" };
  const created = await prisma.watchMetricCheck.create({ data: { ...v.value, enabled, organizationId: ctx.organizationId, serviceId } });
  await audit(ctx, "watch.metric_check_created", serviceId, `Added the V19 Watch metric check ${v.value.name} to ${service.name} (fails when ${v.value.failPercent}% worse)`, detail);
  return { ok: true, id: created.id };
}

/**
 * Add the V19 Hosting checks (server errors, slow responses) a service doesn't have yet, in one press. Needs the
 * service linked to a V19 Hosting app; respects the per-service limit; returns how many were added.
 */
export async function addHostingChecks(ctx: Ctx, serviceId: string): Promise<{ ok: true; added: number } | { ok: false; error: string }> {
  if (!ID_RE.test(serviceId)) return { ok: false, error: "not_found" };
  const service = await prisma.watchService.findFirst({ where: { id: serviceId, organizationId: ctx.organizationId }, select: { id: true, name: true, hostingAppId: true } });
  if (!service) return { ok: false, error: "not_found" };
  if (!service.hostingAppId) return { ok: false, error: "hosting_app_not_linked" };
  const existing = await prisma.watchMetricCheck.findMany({ where: { serviceId }, select: { provider: true, query: true } });
  const missing = HOSTING_CHECK_PRESETS.filter((p) => !existing.some((e) => e.provider === p.provider && e.query === p.query));
  if (!missing.length) return { ok: true, added: 0 };
  if (existing.length + missing.length > MAX_METRIC_CHECKS_PER_SERVICE) return { ok: false, error: "too_many_metrics" };
  for (const preset of missing) {
    await prisma.watchMetricCheck.create({ data: { ...preset, enabled: true, organizationId: ctx.organizationId, serviceId } });
    await audit(ctx, "watch.metric_check_created", serviceId, `Added the V19 Watch metric check ${preset.name} to ${service.name} (fails when ${preset.failPercent}% worse)`, { provider: preset.provider, query: preset.query, direction: preset.direction, warnPercent: preset.warnPercent, failPercent: preset.failPercent, minChange: preset.minChange, enabled: true, oneClick: true });
  }
  return { ok: true, added: missing.length };
}

export async function deleteMetricCheck(ctx: Ctx, serviceId: string, id: string): Promise<boolean> {
  if (!ID_RE.test(id) || !ID_RE.test(serviceId)) return false;
  const c = await prisma.watchMetricCheck.findFirst({ where: { id, serviceId, organizationId: ctx.organizationId }, select: { name: true } });
  if (!c) return false;
  await prisma.watchMetricCheck.delete({ where: { id } });
  await audit(ctx, "watch.metric_check_deleted", serviceId, `Removed the V19 Watch metric check ${c.name}`);
  return true;
}
