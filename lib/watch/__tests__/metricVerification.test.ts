import { describe, expect, it } from "vitest";
import {
  canaryMetricProblem, compareMetric, isLogProvider, METRIC_CONNECTION, minuteCounts, parseLogsInsightsCheck, compareWindows, formatMetric, latestPerCheck, metricCheckDue, metricErrorCode, MIN_POINTS, unreadableMetric, validateMetricCheck,
} from "../metricVerification";
import { releaseHealth } from "../watchKernel";
import { canaryDecision } from "../../hosting/hostingCanary";

const check = { name: "Error rate", direction: "lower_is_better" as const, warnPercent: 20, failPercent: 50, minChange: 0 };
const flat = (v: number, n = 10) => Array.from({ length: n }, () => v);

describe("validateMetricCheck", () => {
  it("accepts a full check and fills defaults", () => {
    const r = validateMetricCheck({ name: " Errors ", provider: "prometheus", query: "sum(rate(x[5m]))" });
    expect(r).toEqual({ ok: true, value: { name: "Errors", provider: "prometheus", query: "sum(rate(x[5m]))", direction: "lower_is_better", warnPercent: 20, failPercent: 50, minChange: 0 } });
  });
  it("refuses bad input with a named error", () => {
    expect(validateMetricCheck({ name: "", provider: "prometheus", query: "x" })).toEqual({ ok: false, error: "name_invalid" });
    expect(validateMetricCheck({ name: "a", provider: "honeycomb", query: "x" })).toEqual({ ok: false, error: "provider_invalid" });
    expect(validateMetricCheck({ name: "a", provider: "datadog", query: "x".repeat(1001) })).toEqual({ ok: false, error: "query_invalid" });
    expect(validateMetricCheck({ name: "a", provider: "aws_cloudwatch", query: "AVG(x)" })).toEqual({ ok: false, error: "query_invalid" });
    expect(validateMetricCheck({ name: "a", provider: "datadog", query: "x", direction: "up" })).toEqual({ ok: false, error: "direction_invalid" });
    expect(validateMetricCheck({ name: "a", provider: "datadog", query: "x", warnPercent: 0 })).toEqual({ ok: false, error: "warn_percent_invalid" });
    expect(validateMetricCheck({ name: "a", provider: "datadog", query: "x", warnPercent: 40, failPercent: 30 })).toEqual({ ok: false, error: "fail_percent_invalid" });
    expect(validateMetricCheck({ name: "a", provider: "datadog", query: "x", minChange: -1 })).toEqual({ ok: false, error: "min_change_invalid" });
  });
  it("takes a CloudWatch Metrics Insights query", () => {
    expect(validateMetricCheck({ name: "Latency", provider: "aws_cloudwatch", query: "SELECT AVG(Latency) FROM \"AWS/ELB\"" }).ok).toBe(true);
  });
});

describe("compareWindows", () => {
  const changedAt = new Date("2026-12-09T10:00:00Z");
  it("waits until the change is five minutes old", () => {
    expect(compareWindows(new Date("2026-12-09T10:04:00Z"), changedAt)).toBeNull();
  });
  it("compares since the change with at least 30 minutes before it", () => {
    const w = compareWindows(new Date("2026-12-09T10:10:00Z"), changedAt)!;
    expect(w.current).toEqual({ from: changedAt, to: new Date("2026-12-09T10:10:00Z") });
    expect(w.baseline).toEqual({ from: new Date("2026-12-09T09:30:00Z"), to: changedAt });
  });
  it("caps the current window at the last hour and mirrors its length before", () => {
    const w = compareWindows(new Date("2026-12-09T12:00:00Z"), changedAt)!;
    expect(w.current.from).toEqual(new Date("2026-12-09T11:00:00Z"));
    expect(w.baseline.from).toEqual(new Date("2026-12-09T09:00:00Z"));
  });
});

describe("metricCheckDue", () => {
  const now = new Date("2026-12-09T10:00:00Z");
  it("runs enabled checks every five minutes", () => {
    expect(metricCheckDue({ enabled: true, lastRunAt: null }, now)).toBe(true);
    expect(metricCheckDue({ enabled: true, lastRunAt: new Date(now.getTime() - 2 * 60_000) }, now)).toBe(false);
    expect(metricCheckDue({ enabled: true, lastRunAt: new Date(now.getTime() - 4 * 60_000) }, now)).toBe(true);
    expect(metricCheckDue({ enabled: false, lastRunAt: null }, now)).toBe(false);
  });
});

describe("compareMetric", () => {
  it("is unknown with too few points, never a pass", () => {
    const r = compareMetric(check, flat(1, MIN_POINTS - 1), flat(1));
    expect(r.verdict).toBe("unknown");
    expect(r.reason).toContain("too few data points since the change");
    expect(compareMetric(check, flat(1), [1]).reason).toContain("before this release went live (1)");
  });
  it("passes when in line or better", () => {
    expect(compareMetric(check, flat(1.1), flat(1)).verdict).toBe("pass");
    expect(compareMetric(check, flat(0.5), flat(1)).verdict).toBe("pass");
  });
  it("is degraded at the warn line and failing at the fail line", () => {
    const d = compareMetric(check, flat(1.25), flat(1));
    expect(d).toMatchObject({ verdict: "degraded", current: 1.25, baseline: 1, changePercent: 25 });
    expect(d.reason).toBe("Error rate: 1.25, was 1 before this release went live, 25% worse (worse at 20%).");
    const f = compareMetric(check, flat(2), flat(1), "canary");
    expect(f.verdict).toBe("failing");
    expect(f.reason).toBe("Error rate: 2, was 1 before the gradual rollout started, 100% worse (fails at 50%).");
  });
  it("reads higher is better the other way", () => {
    const up = { ...check, name: "Success rate", direction: "higher_is_better" as const };
    expect(compareMetric(up, flat(0.4), flat(1)).verdict).toBe("failing");
    expect(compareMetric(up, flat(1.4), flat(1)).verdict).toBe("pass");
  });
  it("ignores changes smaller than the smallest change that matters", () => {
    expect(compareMetric({ ...check, minChange: 0.5 }, flat(1.4), flat(1)).verdict).toBe("pass");
  });
  it("never fails on a 0 baseline without a smallest change, and fails past one", () => {
    const noFloor = compareMetric(check, flat(0.02), flat(0));
    expect(noFloor.verdict).toBe("degraded");
    expect(noFloor.changePercent).toBeNull();
    expect(noFloor.reason).toContain("set a smallest change");
    expect(compareMetric({ ...check, minChange: 0.01 }, flat(0.02), flat(0)).verdict).toBe("failing");
    expect(compareMetric({ ...check, minChange: 0.05 }, flat(0.02), flat(0)).verdict).toBe("pass");
  });
  it("drops NaN and Infinity before judging", () => {
    expect(compareMetric(check, [NaN, Infinity, 1], flat(1)).verdict).toBe("unknown");
  });
});

describe("unreadable metrics", () => {
  it("says what went wrong in plain words", () => {
    expect(unreadableMetric("Errors", "metric_series_count:3").reason).toBe("Errors: the query returned 3 series; make it return exactly one, for example with sum() or avg().");
    expect(unreadableMetric("Errors", "metric_provider_not_connected").reason).toContain("isn't connected");
    expect(unreadableMetric("Errors", "datadog_api_failed:403")).toMatchObject({ verdict: "unknown", reason: "Errors: V19 couldn't read the metric (datadog_api_failed:403)." });
  });
  it("keeps only safe error codes", () => {
    expect(metricErrorCode(new Error("prometheus_api_failed:500"))).toBe("prometheus_api_failed:500");
    expect(metricErrorCode(new Error("connect ECONNREFUSED 10.0.0.1:443"))).toBe("metric_read_failed");
    expect(metricErrorCode("x")).toBe("metric_read_failed");
  });
  it("formats values plainly", () => {
    expect(formatMetric(0.012345)).toBe("0.01235");
    expect(formatMetric(1234.5)).toBe("1235");
    expect(formatMetric(0)).toBe("0");
    expect(formatMetric(12_000_000)).toBe("1.20e+7");
  });
});

describe("latest results", () => {
  const at = (m: number) => new Date(Date.UTC(2026, 11, 9, 10, m));
  it("keeps the newest result of each check that still exists, in check order", () => {
    const rows = [{ checkId: "a", at: at(1), v: 1 }, { checkId: "a", at: at(5), v: 2 }, { checkId: "b", at: at(3), v: 3 }, { checkId: "gone", at: at(9), v: 4 }];
    expect(latestPerCheck(rows, ["b", "a"]).map((r) => r.v)).toEqual([3, 2]);
  });
  it("turns only a failing metric into a canary rollback reason", () => {
    expect(canaryMetricProblem([{ verdict: "unknown", reason: "x" }, { verdict: "degraded", reason: "y" }])).toBeNull();
    expect(canaryMetricProblem([{ verdict: "failing", reason: "Errors: 2, was 1, 100% worse (fails at 50%)." }])).toBe("a metric got much worse: Errors: 2, was 1, 100% worse (fails at 50%)");
  });
});

describe("metric checks in the Watch verdict", () => {
  const empty = { probes: [], baselineProbes: [], traffic: null, baselineTraffic: null };
  it("judges a release on metrics alone when there are no HTTP checks", () => {
    const h = releaseHealth({ ...empty, metrics: [{ name: "Errors", verdict: "failing", reason: "Errors: much worse." }] });
    expect(h.verdict).toBe("failing");
    expect(h.reasons).toEqual(["Errors: much worse."]);
  });
  it("says metrics are in line when they pass", () => {
    const h = releaseHealth({ ...empty, metrics: [{ name: "Errors", verdict: "pass", reason: "fine" }] });
    expect(h).toMatchObject({ verdict: "healthy", reasons: ["Metric checks are in line with before this release."] });
  });
  it("never counts an unreadable metric as a pass and says it could not be read", () => {
    const h = releaseHealth({ ...empty, metrics: [{ name: "Errors", verdict: "unknown", reason: "Errors: V19 couldn't read the metric (x)." }] });
    expect(h.verdict).toBe("unknown");
    expect(h.reasons).toContain("Errors: V19 couldn't read the metric (x).");
    const probes = [0, 1].map((i) => ({ at: new Date(Date.UTC(2026, 11, 9, 10, i)), checkId: "c", ok: true, latencyMs: 10 }));
    const withChecks = releaseHealth({ ...empty, probes, metrics: [{ name: "Errors", verdict: "unknown", reason: "Errors: unread." }] });
    expect(withChecks.verdict).toBe("healthy");
    expect(withChecks.reasons).toEqual(["Every check run since this release went live passed.", "Errors: unread."]);
  });
  it("lets a degraded metric make the release degraded", () => {
    expect(releaseHealth({ ...empty, metrics: [{ name: "p95", verdict: "degraded", reason: "p95 worse." }] }).verdict).toBe("degraded");
  });
});

describe("metric checks in the canary decision", () => {
  const row = { steps: [10, 50], step: 0, stepAt: new Date("2026-12-09T10:00:00Z"), stepMinutes: 10, autoRollback: true, stats: { minutes: [] } };
  const later = new Date("2026-12-09T10:30:00Z");
  it("rolls the canary back on a failing metric when automatic rollback is on", () => {
    expect(canaryDecision({ ...row, metricProblem: "a metric got much worse: Errors" }, later)).toEqual({ action: "rollback", reason: "a metric got much worse: Errors" });
  });
  it("holds instead of moving on when automatic rollback is off", () => {
    expect(canaryDecision({ ...row, autoRollback: false, metricProblem: "a metric got much worse" }, later)).toEqual({ action: "hold" });
    expect(canaryDecision({ ...row, autoRollback: false, metricProblem: null }, later)).toEqual({ action: "advance", step: 1 });
  });
});

describe("log checks", () => {
  it("parses CloudWatch Logs checks and refuses ones that aggregate themselves", () => {
    expect(parseLogsInsightsCheck("/aws/lambda/checkout, /ecs/api | filter @message like /ERROR/")).toEqual({ logGroups: ["/aws/lambda/checkout", "/ecs/api"], commands: "filter @message like /ERROR/" });
    expect(parseLogsInsightsCheck("filter @message like /ERROR/")).toBeNull();
    expect(parseLogsInsightsCheck("/a | filter x | stats count(*)")).toBeNull();
    expect(parseLogsInsightsCheck("/a | filter x | limit 5")).toBeNull();
    expect(parseLogsInsightsCheck("a,b,c,d,e,f | filter x")).toBeNull();
    expect(parseLogsInsightsCheck("bad group! | filter x")).toBeNull();
  });
  it("validates log checks by provider", () => {
    expect(validateMetricCheck({ name: "Errors", provider: "aws_cloudwatch_logs", query: "/aws/lambda/checkout | filter @message like /ERROR/" }).ok).toBe(true);
    expect(validateMetricCheck({ name: "Errors", provider: "aws_cloudwatch_logs", query: "SELECT 1" })).toEqual({ ok: false, error: "query_invalid" });
    expect(validateMetricCheck({ name: "Errors", provider: "datadog_logs", query: "service:checkout status:error" }).ok).toBe(true);
  });
  it("reads through the provider's own connection", () => {
    expect(METRIC_CONNECTION.datadog_logs).toBe("datadog");
    expect(METRIC_CONNECTION.aws_cloudwatch_logs).toBe("aws_cloudwatch");
    expect(isLogProvider("datadog_logs")).toBe(true);
    expect(isLogProvider("datadog")).toBe(false);
  });
  it("counts whole minutes in the window, filling the quiet ones with 0", () => {
    const window = { from: new Date("2026-12-09T10:00:30Z"), to: new Date("2026-12-09T10:05:10Z") };
    const buckets = [{ at: new Date("2026-12-09T10:00:00Z"), count: 9 }, { at: new Date("2026-12-09T10:02:00Z"), count: 3 }, { at: new Date("2026-12-09T10:04:00Z"), count: 1 }, { at: new Date("2026-12-09T10:05:00Z"), count: 7 }];
    expect(minuteCounts(buckets, window)).toEqual([0, 3, 0, 1]);
    expect(minuteCounts(buckets, { from: window.from, to: window.from })).toEqual([]);
  });
  it("says counts are a minute", () => {
    expect(compareMetric({ ...check, name: "Checkout errors", provider: "datadog_logs" }, flat(3), flat(1)).reason).toBe("Checkout errors: 3 a minute, was 1 a minute before this release went live, 200% worse (fails at 50%).");
  });
});

describe("New Relic and Dynatrace checks (round 19)", () => {
  it("reads an optional account ID and one NRQL SELECT", async () => {
    const { parseNrqlCheck } = await import("../metricVerification");
    expect(parseNrqlCheck("SELECT count(*) FROM Transaction")).toEqual({ accountId: null, nrql: "SELECT count(*) FROM Transaction" });
    expect(parseNrqlCheck("1234567 | select average(duration) FROM Transaction")).toEqual({ accountId: 1234567, nrql: "select average(duration) FROM Transaction" });
  });
  it("refuses clauses V19 adds itself or that split the series", async () => {
    const { parseNrqlCheck } = await import("../metricVerification");
    for (const q of ["SELECT count(*) FROM X SINCE 1 hour ago", "SELECT count(*) FROM X TIMESERIES", "SELECT count(*) FROM X FACET appName", "SELECT count(*) FROM X COMPARE WITH 1 week ago", "SELECT count(*) FROM X LIMIT 5", "FROM X SELECT count(*)", "SELECT 1; SELECT 2", "0 | SELECT count(*) FROM X"]) expect(parseNrqlCheck(q)).toBeNull();
  });
  it("validates both providers like the others", async () => {
    const { validateMetricCheck } = await import("../metricVerification");
    expect(validateMetricCheck({ name: "Errors", provider: "newrelic", query: "SELECT count(*) FROM TransactionError" }).ok).toBe(true);
    expect(validateMetricCheck({ name: "Errors", provider: "newrelic", query: "SELECT count(*) FROM X FACET host" })).toEqual({ ok: false, error: "query_invalid" });
    expect(validateMetricCheck({ name: "Latency", provider: "dynatrace", query: "builtin:service.response.time:avg" }).ok).toBe(true);
  });
});
