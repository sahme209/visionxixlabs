/**
 * V19 Watch metric checks, pure rules (no I/O). During a gradual rollout (canary) and the soak after a release goes
 * live, V19 queries the customer's own Prometheus, Datadog, Amazon CloudWatch, New Relic or Dynatrace, compares the metric since the change
 * with the same metric just before it, and says plainly whether it got worse. A failing comparison feeds the Watch
 * verdict (so Watch's rollback mode acts) and the V19 Hosting canary's automatic rollback. A metric V19 could not
 * read, or with too few points, is "unknown": never a pass, and never a reason to roll back.
 *
 * Log checks (Datadog Logs, CloudWatch Logs Insights) are metric checks whose series V19 builds itself: matching log
 * lines counted per whole minute, with minutes the provider left out counted as 0 (the query ran and matched nothing).
 */

export const METRIC_PROVIDERS = ["prometheus", "datadog", "aws_cloudwatch", "newrelic", "dynatrace", "datadog_logs", "aws_cloudwatch_logs", "v19_hosting"] as const;
export type MetricProvider = (typeof METRIC_PROVIDERS)[number];
export const METRIC_PROVIDER_LABEL: Record<MetricProvider, string> = { prometheus: "Prometheus or Grafana", datadog: "Datadog", aws_cloudwatch: "Amazon CloudWatch", newrelic: "New Relic (NRQL)", dynatrace: "Dynatrace", datadog_logs: "Datadog Logs (count)", aws_cloudwatch_logs: "CloudWatch Logs (count)", v19_hosting: "V19 Hosting traffic" };
/** Log checks count matching log lines a minute; they read through the same connection as the provider's metrics. */
/** Log lines can take a minute or two to become searchable, so the newest minutes are never counted. */
export const LOG_INGEST_LAG_MINUTES = 2;
export const LOG_PROVIDERS = ["datadog_logs", "aws_cloudwatch_logs"] as const satisfies readonly MetricProvider[];
export const isLogProvider = (p: string): boolean => (LOG_PROVIDERS as readonly string[]).includes(p);
/** The release-signal connection a provider reads through; V19 Hosting traffic needs none, V19 serves it itself. */
export const METRIC_CONNECTION: Record<MetricProvider, "prometheus" | "datadog" | "aws_cloudwatch" | "newrelic" | "dynatrace" | null> = { prometheus: "prometheus", datadog: "datadog", aws_cloudwatch: "aws_cloudwatch", newrelic: "newrelic", dynatrace: "dynatrace", datadog_logs: "datadog", aws_cloudwatch_logs: "aws_cloudwatch", v19_hosting: null };
export const METRIC_QUERY_HINT: Record<MetricProvider, string> = {
  prometheus: "A PromQL query that returns one series, e.g. sum(rate(http_requests_total{job=\"checkout\",code=~\"5..\"}[5m])) / sum(rate(http_requests_total{job=\"checkout\"}[5m]))",
  datadog: "A Datadog metric query that returns one series, e.g. avg:trace.http.request.duration{service:checkout}",
  aws_cloudwatch: "A CloudWatch Metrics Insights query that returns one series, e.g. SELECT AVG(TargetResponseTime) FROM \"AWS/ApplicationELB\" WHERE LoadBalancer = 'app/checkout/abc'",
  newrelic: "A NRQL SELECT that returns one value; V19 adds SINCE, UNTIL and TIMESERIES 1 minute. Start with an account ID and | when your key sees several accounts, e.g. 1234567 | SELECT percentage(count(*), WHERE error IS true) FROM Transaction WHERE appName = 'checkout'",
  dynatrace: "A metric selector that returns one series, e.g. builtin:service.response.time:filter(eq(\"dt.entity.service\",\"SERVICE-1234\")):avg",
  datadog_logs: "A Datadog log search; V19 counts matching logs a minute, e.g. service:checkout status:error",
  aws_cloudwatch_logs: "Log groups, then | and a Logs Insights filter; V19 counts matching lines a minute, e.g. /aws/lambda/checkout | filter @message like /ERROR/",
  v19_hosting: "5xx_share (percent of requests answered with a 5xx) or p95_ms (slowest 5% of responses, in milliseconds)",
};

// ---------- V19 Hosting traffic: checks that need no setup ----------

/** What a V19 Hosting check measures, from the traffic V19's own proxy records each minute. */
export const HOSTING_QUERIES = ["5xx_share", "p95_ms"] as const;
export type HostingQuery = (typeof HOSTING_QUERIES)[number];
export const HOSTING_QUERY_LABEL: Record<HostingQuery, string> = { "5xx_share": "Share of requests answered with a 5xx, in percent", p95_ms: "Slowest 5% of responses, in milliseconds" };
/** A minute with fewer requests than this says too little about a share or a p95, so it is left out (never counted as 0). */
export const HOSTING_MIN_REQUESTS_PER_MINUTE = 5;

/**
 * The two checks a Watch service on a V19 Hosting app can add in one press. The smallest change keeps a quiet app from
 * failing on noise: 0.1% → 0.4% of requests is 300% worse but under one percentage point, so it stays in line.
 */
export const HOSTING_CHECK_PRESETS: ReadonlyArray<{ name: string; provider: "v19_hosting"; query: HostingQuery; direction: "lower_is_better"; warnPercent: number; failPercent: number; minChange: number }> = [
  { name: "Server errors (V19 Hosting)", provider: "v19_hosting", query: "5xx_share", direction: "lower_is_better", warnPercent: 50, failPercent: 100, minChange: 1 },
  { name: "Slow responses (V19 Hosting)", provider: "v19_hosting", query: "p95_ms", direction: "lower_is_better", warnPercent: 25, failPercent: 50, minChange: 100 },
];

/** One minute of one hosting slot, as the server agent reports it. */
export interface HostingMinuteSample { at: Date; requests: number; status5xx: number; p95Ms: number | null }

/**
 * Per-minute values for a V19 Hosting check, oldest first. Several slots of the same app in the same minute are added
 * together (requests and 5xx); their p95 is the highest slot p95, so a slow slot is never averaged away. Minutes with
 * fewer than HOSTING_MIN_REQUESTS_PER_MINUTE requests, or with no p95 reported, are left out: no traffic is not a value.
 */
export function hostingMinuteSeries(samples: readonly HostingMinuteSample[], query: HostingQuery): number[] {
  const minutes = new Map<number, { requests: number; errors: number; p95: number | null }>();
  for (const s of samples) {
    if (!Number.isFinite(s.requests) || s.requests < 0) continue;
    const key = Math.floor(s.at.getTime() / 60_000);
    const m = minutes.get(key) ?? { requests: 0, errors: 0, p95: null };
    m.requests += s.requests;
    m.errors += Math.max(0, s.status5xx);
    if (s.p95Ms !== null && Number.isFinite(s.p95Ms) && s.requests > 0) m.p95 = m.p95 === null ? s.p95Ms : Math.max(m.p95, s.p95Ms);
    minutes.set(key, m);
  }
  return [...minutes.entries()].sort((a, b) => a[0] - b[0]).flatMap(([, m]) => {
    if (m.requests < HOSTING_MIN_REQUESTS_PER_MINUTE) return [];
    if (query === "5xx_share") return [(Math.min(m.errors, m.requests) / m.requests) * 100];
    return m.p95 === null ? [] : [m.p95];
  });
}

const LOG_GROUP = /^[A-Za-z0-9._/#-]{1,512}$/;
/**
 * A CloudWatch Logs check: "<group>[, <group> …] | <Logs Insights commands>". V19 adds its own
 * "| stats count(*) by bin(1m)", so the commands may not aggregate themselves. Null when it doesn't parse.
 */
export function parseLogsInsightsCheck(query: string): { logGroups: string[]; commands: string } | null {
  const bar = query.indexOf("|");
  if (bar < 0) return null;
  const logGroups = query.slice(0, bar).split(",").map((g) => g.trim()).filter(Boolean);
  const commands = query.slice(bar + 1).trim();
  if (logGroups.length === 0 || logGroups.length > 5 || !logGroups.every((g) => LOG_GROUP.test(g))) return null;
  if (!commands || /\b(stats|limit|dedup)\b/i.test(commands)) return null;
  return { logGroups, commands };
}

/**
 * Counts per whole minute inside a window, oldest first: the minutes from the first whole minute at or after `from`
 * to the last that ends by `to`. Buckets outside the window are ignored; minutes with no bucket count as 0.
 */
export function minuteCounts(buckets: ReadonlyArray<{ at: Date; count: number }>, window: TimeWindow): number[] {
  const first = Math.ceil(window.from.getTime() / 60_000), end = Math.floor(window.to.getTime() / 60_000);
  if (end <= first) return [];
  const counts = new Array<number>(Math.min(end - first, 24 * 60)).fill(0);
  for (const b of buckets) {
    const minute = Math.floor(b.at.getTime() / 60_000) - first;
    if (minute >= 0 && minute < counts.length && Number.isFinite(b.count) && b.count >= 0) counts[minute] += b.count;
  }
  return counts;
}

export const METRIC_DIRECTIONS = ["lower_is_better", "higher_is_better"] as const;
export type MetricDirection = (typeof METRIC_DIRECTIONS)[number];
export const METRIC_DIRECTION_LABEL: Record<MetricDirection, string> = { lower_is_better: "Lower is better (errors, latency)", higher_is_better: "Higher is better (success rate, throughput)" };

export const MAX_METRIC_CHECKS_PER_SERVICE = 5;
/** Each metric check runs at most every five minutes, and only while a canary runs or inside the service's soak window. */
export const METRIC_INTERVAL_MINUTES = 5;
/** The window since the change is capped at the last hour, so a long soak compares like with like. */
export const MAX_CURRENT_MINUTES = 60;
/** Wait this long after the change before comparing: earlier there is too little to judge. */
export const MIN_CURRENT_MINUTES = 5;
/** The window before the change is at least this long, so one quiet minute cannot make the baseline. */
export const MIN_BASELINE_MINUTES = 30;
/** Each window needs at least this many data points. */
export const MIN_POINTS = 3;

export interface MetricCheckInput {
  name: string; provider: MetricProvider; query: string; direction: MetricDirection;
  /** Worse by this percentage or more: degraded. */
  warnPercent: number;
  /** Worse by this percentage or more: failing (Watch acts, a canary rolls back). */
  failPercent: number;
  /** Changes smaller than this, in the metric's own unit, never count. Needed when the metric can be 0. */
  minChange: number;
}
export type MetricCheckError = "name_invalid" | "provider_invalid" | "query_invalid" | "direction_invalid" | "warn_percent_invalid" | "fail_percent_invalid" | "min_change_invalid";

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

export function validateMetricCheck(raw: Record<string, unknown>): { ok: true; value: MetricCheckInput } | { ok: false; error: MetricCheckError } {
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name || name.length > 80 || CONTROL.test(name)) return { ok: false, error: "name_invalid" };
  const provider = raw.provider;
  if (typeof provider !== "string" || !(METRIC_PROVIDERS as readonly string[]).includes(provider)) return { ok: false, error: "provider_invalid" };
  const query = typeof raw.query === "string" ? raw.query.trim() : "";
  if (!query || query.length > 1000 || CONTROL.test(query)) return { ok: false, error: "query_invalid" };
  if (provider === "aws_cloudwatch" && !/^select\s/i.test(query)) return { ok: false, error: "query_invalid" };
  if (provider === "aws_cloudwatch_logs" && !parseLogsInsightsCheck(query)) return { ok: false, error: "query_invalid" };
  if (provider === "newrelic" && !parseNrqlCheck(query)) return { ok: false, error: "query_invalid" };
  if (provider === "v19_hosting" && !(HOSTING_QUERIES as readonly string[]).includes(query)) return { ok: false, error: "query_invalid" };
  const direction = raw.direction ?? "lower_is_better";
  if (typeof direction !== "string" || !(METRIC_DIRECTIONS as readonly string[]).includes(direction)) return { ok: false, error: "direction_invalid" };
  const warnPercent = raw.warnPercent === undefined ? 20 : Number(raw.warnPercent);
  if (!Number.isInteger(warnPercent) || warnPercent < 1 || warnPercent > 500) return { ok: false, error: "warn_percent_invalid" };
  const failPercent = raw.failPercent === undefined ? 50 : Number(raw.failPercent);
  if (!Number.isInteger(failPercent) || failPercent < warnPercent || failPercent > 1000) return { ok: false, error: "fail_percent_invalid" };
  const minChange = raw.minChange === undefined || raw.minChange === null || raw.minChange === "" ? 0 : Number(raw.minChange);
  if (!Number.isFinite(minChange) || minChange < 0 || minChange > 1e12) return { ok: false, error: "min_change_invalid" };
  return { ok: true, value: { name, provider: provider as MetricProvider, query, direction: direction as MetricDirection, warnPercent, failPercent, minChange } };
}

/** NRQL clauses V19 adds or that would make more than one series; a check that writes them is refused. */
const NRQL_RESERVED = /\b(SINCE|UNTIL|TIMESERIES|FACET|COMPARE\s+WITH|LIMIT|SLIDE\s+BY)\b/i;

/**
 * A New Relic check: an optional account ID and |, then one NRQL SELECT. V19 adds the time clauses, so SINCE, UNTIL,
 * TIMESERIES, FACET, COMPARE WITH, LIMIT and SLIDE BY are refused (they would move the windows or split the series).
 */
export function parseNrqlCheck(query: string): { accountId: number | null; nrql: string } | null {
  const m = query.match(/^\s*(?:(\d{1,12})\s*\|\s*)?(select\s[\s\S]+)$/i);
  if (!m) return null;
  const nrql = m[2].trim();
  if (NRQL_RESERVED.test(nrql) || nrql.includes(";")) return null;
  const accountId = m[1] ? Number(m[1]) : null;
  if (accountId !== null && (!Number.isSafeInteger(accountId) || accountId < 1)) return null;
  return { accountId, nrql };
}

export interface TimeWindow { from: Date; to: Date }

/**
 * The two windows to compare: since the change (capped at the last hour) and the same length just before it
 * (at least 30 minutes). Null while the change is under five minutes old.
 */
export function compareWindows(now: Date, changedAt: Date): { current: TimeWindow; baseline: TimeWindow } | null {
  const from = new Date(Math.max(changedAt.getTime(), now.getTime() - MAX_CURRENT_MINUTES * 60_000));
  const length = now.getTime() - from.getTime();
  if (length < MIN_CURRENT_MINUTES * 60_000) return null;
  const baselineLength = Math.max(length, MIN_BASELINE_MINUTES * 60_000);
  return { current: { from, to: now }, baseline: { from: new Date(changedAt.getTime() - baselineLength), to: changedAt } };
}

/**
 * The windows a comparison actually measured. Log counts leave out the newest minutes (ingestion lag), so their
 * current window ends that much earlier; metrics measure the windows as given.
 */
export function measuredWindows(provider: string, windows: { current: TimeWindow; baseline: TimeWindow }, now: Date): { current: TimeWindow; baseline: TimeWindow } {
  if (!isLogProvider(provider)) return windows;
  const end = (to: Date) => new Date(Math.min(to.getTime(), now.getTime() - LOG_INGEST_LAG_MINUTES * 60_000));
  return { current: { from: windows.current.from, to: end(windows.current.to) }, baseline: { from: windows.baseline.from, to: end(windows.baseline.to) } };
}

/** Is it time to run this metric check again? */
export function metricCheckDue(check: { enabled: boolean; lastRunAt: Date | null }, now: Date): boolean {
  return check.enabled && (check.lastRunAt === null || now.getTime() - check.lastRunAt.getTime() >= (METRIC_INTERVAL_MINUTES - 1) * 60_000);
}

export const METRIC_VERDICTS = ["pass", "degraded", "failing", "unknown"] as const;
export type MetricVerdict = (typeof METRIC_VERDICTS)[number];
export const METRIC_VERDICT_LABEL: Record<MetricVerdict, string> = { pass: "In line", degraded: "Worse", failing: "Much worse", unknown: "Not known" };

/** What a comparison is about: the release that went live, or the canary of a gradual rollout. */
export type MetricSubject = "release" | "canary";

export interface MetricComparison { verdict: MetricVerdict; current: number | null; baseline: number | null; changePercent: number | null; reason: string }

const mean = (values: readonly number[]) => values.reduce((n, v) => n + v, 0) / values.length;

/** A metric value in plain digits: at most four significant figures, no exponent for ordinary values. */
export function formatMetric(v: number): string {
  if (v === 0) return "0";
  const abs = Math.abs(v);
  if (abs >= 1e6 || abs < 1e-4) return v.toExponential(2);
  return String(Number(v.toPrecision(4)));
}

/** The unit a V19 Hosting value is written in: "%" for the 5xx share, " ms" for p95. */
const hostingUnit = (check: { query?: string }) => (check.query === "5xx_share" ? "%" : check.query === "p95_ms" ? " ms" : "");

const before = (subject: MetricSubject) => (subject === "canary" ? "before the gradual rollout started" : "before this release went live");

/**
 * Compare the window since the change with the window before it. Only a change in the "worse" direction counts.
 * A baseline of 0 has no percentage: then only a minimum change set on the check can make it failing; without one
 * it is at most degraded, so an automatic rollback never rests on a ratio that does not exist.
 */
export function compareMetric(check: Pick<MetricCheckInput, "name" | "direction" | "warnPercent" | "failPercent" | "minChange"> & { provider?: string; query?: string }, current: readonly number[], baseline: readonly number[], subject: MetricSubject = "release"): MetricComparison {
  const finite = (xs: readonly number[]) => xs.filter((x) => Number.isFinite(x));
  const c = finite(current), b = finite(baseline);
  if (c.length < MIN_POINTS || b.length < MIN_POINTS) {
    const which = c.length < MIN_POINTS ? `since the change (${c.length})` : `${before(subject)} (${b.length})`;
    return { verdict: "unknown", current: c.length ? mean(c) : null, baseline: b.length ? mean(b) : null, changePercent: null, reason: `${check.name}: too few data points ${which} to compare; at least ${MIN_POINTS} are needed in each window.` };
  }
  const cur = mean(c), base = mean(b);
  const worse = check.direction === "lower_is_better" ? cur - base : base - cur;
  const per = check.provider && isLogProvider(check.provider) ? " a minute" : check.provider === "v19_hosting" ? hostingUnit(check) : "";
  const was = `${formatMetric(cur)}${per}, was ${formatMetric(base)}${per} ${before(subject)}`;
  if (worse <= 0 || worse <= check.minChange) return { verdict: "pass", current: cur, baseline: base, changePercent: base === 0 ? null : Math.round(((cur - base) / Math.abs(base)) * 1000) / 10, reason: `${check.name}: ${was}, in line.` };
  if (base === 0) {
    const verdict: MetricVerdict = check.minChange > 0 ? "failing" : "degraded";
    return { verdict, current: cur, baseline: base, changePercent: null, reason: `${check.name}: ${was}${check.minChange > 0 ? `, more than the ${formatMetric(check.minChange)} change you set` : "; set a smallest change that matters so V19 can judge a metric that starts at 0"}.` };
  }
  const pct = Math.round((worse / Math.abs(base)) * 1000) / 10;
  const verdict: MetricVerdict = pct >= check.failPercent ? "failing" : pct >= check.warnPercent ? "degraded" : "pass";
  const signed = Math.round(((cur - base) / Math.abs(base)) * 1000) / 10;
  return { verdict, current: cur, baseline: base, changePercent: signed, reason: `${check.name}: ${was}, ${pct}% worse${verdict === "failing" ? ` (fails at ${check.failPercent}%)` : verdict === "degraded" ? ` (worse at ${check.warnPercent}%)` : ""}.` };
}

/** A metric V19 could not read: the reason in plain words, never the provider's raw error. */
export function unreadableMetric(name: string, code: string): MetricComparison {
  const series = /^metric_series_count:(\d+)$/.exec(code);
  const reason = series
    ? `${name}: the query returned ${series[1]} series; make it return exactly one, for example with sum() or avg().`
    : code === "metric_provider_not_connected" ? `${name}: that provider isn't connected for this workspace; connect it in Integrations → Release signals.`
    : code === "hosting_app_not_linked" ? `${name}: this Watch service isn't linked to a V19 Hosting app any more, so there is no traffic to compare.`
    : `${name}: V19 couldn't read the metric (${code}).`;
  return { verdict: "unknown", current: null, baseline: null, changePercent: null, reason };
}

/** A safe short code from any thrown error: provider error codes pass, anything else becomes metric_read_failed. */
export function metricErrorCode(err: unknown): string {
  const message = err instanceof Error ? err.message : "";
  return /^[a-z0-9_]{3,60}(:\d{1,5})?$/.test(message) ? message : "metric_read_failed";
}

export interface MetricResultLine { checkId: string; name: string; verdict: MetricVerdict; reason: string; at: Date }

/** The newest result of each metric check that still exists, in check order. */
export function latestPerCheck<T extends { checkId: string; at: Date }>(results: readonly T[], checkIds: readonly string[]): T[] {
  const latest = new Map<string, T>();
  for (const r of results) { const seen = latest.get(r.checkId); if (!seen || r.at > seen.at) latest.set(r.checkId, r); }
  return checkIds.flatMap((id) => (latest.has(id) ? [latest.get(id)!] : []));
}

/** The first failing metric of a canary as a rollback reason, or null (unknown and degraded never roll back). */
export function canaryMetricProblem(results: readonly Pick<MetricResultLine, "verdict" | "reason">[]): string | null {
  const failing = results.find((r) => r.verdict === "failing");
  return failing ? `a metric got much worse: ${failing.reason.replace(/\.$/, "")}` : null;
}
