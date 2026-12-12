import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("node:dns/promises", () => ({ lookup: vi.fn(async () => [{ address: "93.184.216.34" }]) }));
import { parseRangeSeries, PrometheusReadClient, rangeStepSeconds } from "../prometheus/prometheusReadClient";
import { DatadogReadClient, parseQuerySeries } from "../datadog/datadogReadClient";
import { readCloudWatchMetric } from "../cloudalarms/cloudAlarmsReadClient";
import { NewRelicReadClient, onlyAccount, parseNrqlSeries } from "../newrelic/newRelicReadClient";
import { DynatraceReadClient, parseMetricSeries } from "../dynatrace/dynatraceReadClient";

const from = new Date("2026-12-09T10:00:00Z"), to = new Date("2026-12-09T10:30:00Z");
afterEach(() => vi.unstubAllGlobals());

describe("Prometheus range series", () => {
  it("reads one series and drops NaN", () => {
    expect(parseRangeSeries({ status: "success", data: { resultType: "matrix", result: [{ metric: {}, values: [[1, "0.5"], [2, "NaN"], [3, "1"]] }] } })).toEqual([0.5, 1]);
  });
  it("refuses more or fewer than one series", () => {
    expect(() => parseRangeSeries({ status: "success", data: { resultType: "matrix", result: [] } })).toThrow("metric_series_count:0");
    expect(() => parseRangeSeries({ status: "success", data: { resultType: "matrix", result: [{ values: [] }, { values: [] }] } })).toThrow("metric_series_count:2");
    expect(() => parseRangeSeries({ status: "error" })).toThrow("prometheus_response_invalid");
  });
  it("asks for at most about 250 points", () => {
    expect(rangeStepSeconds(from, to)).toBe(60);
    expect(rangeStepSeconds(from, new Date(from.getTime() + 24 * 3_600_000))).toBe(360);
  });
  it("sends a read-only range query with the connection's auth", async () => {
    const fetchMock = vi.fn(async () => Response.json({ status: "success", data: { resultType: "matrix", result: [{ values: [[1, "2"]] }] } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(new PrometheusReadClient("https://prom.example.com", { token: "t", user: "42" }).queryRange("sum(up)", from, to)).resolves.toEqual([2]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://prom.example.com/api/v1/query_range?query=sum%28up%29&start=1796810400&end=1796812200&step=60");
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from("42:t").toString("base64")}`);
  });
});

describe("Datadog query series", () => {
  it("reads one series and drops null points", () => {
    expect(parseQuerySeries({ status: "ok", series: [{ pointlist: [[1, 3], [2, null], [3, 4]] }] })).toEqual([3, 4]);
    expect(() => parseQuerySeries({ status: "ok", series: [] })).toThrow("metric_series_count:0");
    expect(() => parseQuerySeries({ status: "error" })).toThrow("datadog_response_invalid");
  });
  it("queries the site's metric API with both keys", async () => {
    const fetchMock = vi.fn(async () => Response.json({ status: "ok", series: [{ pointlist: [[1, 5]] }] }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(new DatadogReadClient("datadoghq.eu", "a".repeat(32), "b".repeat(40)).querySeries("avg:x{service:y}", from, to)).resolves.toEqual([5]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url.startsWith("https://api.datadoghq.eu/api/v1/query?from=1796810400&to=1796812200&query=")).toBe(true);
    expect((init.headers as Record<string, string>)["dd-application-key"]).toBe("b".repeat(40));
  });
});

describe("CloudWatch metric", () => {
  const sts = () => vi.fn(async () => new Response("<AccessKeyId>AK</AccessKeyId><SecretAccessKey>SK</SecretAccessKey><SessionToken>ST</SessionToken>"));
  const input = { organizationId: "org1", region: "us-east-2", roleArn: "arn:aws:iam::123456789012:role/v19", query: "SELECT AVG(Latency) FROM \"AWS/ELB\"", from, to, now: to };
  it("assumes the keyless role and reads one Metrics Insights series", async () => {
    const getMetricData = vi.fn(async () => [{ values: [1, 2, 3] }]);
    await expect(readCloudWatchMetric(input, { fetchImpl: sts() as never, sign: async () => "t", describeAlarms: vi.fn(), getMetricData })).resolves.toEqual([1, 2, 3]);
    expect(getMetricData).toHaveBeenCalledWith({ region: "us-east-2", query: input.query, from, to, periodSeconds: 60, credentials: { accessKeyId: "AK", secretAccessKey: "SK", sessionToken: "ST" } });
  });
  it("refuses several series, non-SELECT queries and says when AWS refused", async () => {
    const deps = { fetchImpl: sts() as never, sign: async () => "t", describeAlarms: vi.fn() };
    await expect(readCloudWatchMetric(input, { ...deps, getMetricData: async () => [{ values: [] }, { values: [] }] })).rejects.toThrow("metric_series_count:2");
    await expect(readCloudWatchMetric({ ...input, query: "AVG(x)" }, { ...deps, getMetricData: vi.fn() })).rejects.toThrow("cloudwatch_query_invalid");
    await expect(readCloudWatchMetric(input, { ...deps, getMetricData: async () => { throw Object.assign(new Error("denied"), { $metadata: { httpStatusCode: 403 } }); } })).rejects.toThrow("cloudwatch_api_failed:403");
  });
});

describe("New Relic NRQL series (round 19)", () => {
  const wrap = (results: unknown[]) => ({ data: { actor: { account: { nrql: { results } } } } });
  const key = "NRAK-ABCDEFGHIJKLMNOPQRSTUVWX";
  it("reads one value a minute, unwraps percentile objects and drops empty minutes", () => {
    expect(parseNrqlSeries(wrap([{ beginTimeSeconds: 1, endTimeSeconds: 61, count: 4 }, { beginTimeSeconds: 61, endTimeSeconds: 121, count: null }]))).toEqual([4]);
    expect(parseNrqlSeries(wrap([{ beginTimeSeconds: 1, "percentile.duration": { "95": 0.3 } }]))).toEqual([0.3]);
  });
  it("refuses several values or a facet, and a malformed answer", () => {
    expect(() => parseNrqlSeries(wrap([{ beginTimeSeconds: 1, a: 1, b: 2 }]))).toThrow("metric_series_count:2");
    expect(() => parseNrqlSeries(wrap([{ beginTimeSeconds: 1, facet: "x", a: 1 }]))).toThrow("metric_series_count:2");
    expect(() => parseNrqlSeries({ data: {} })).toThrow("newrelic_response_invalid");
  });
  it("needs exactly one account when the check names none", () => {
    expect(onlyAccount({ data: { actor: { accounts: [{ id: 7 }] } } })).toBe(7);
    expect(() => onlyAccount({ data: { actor: { accounts: [{ id: 7 }, { id: 8 }] } } })).toThrow("newrelic_account_required");
  });
  it("asks NerdGraph a read query with V19's own time clauses", async () => {
    const fetchMock = vi.fn(async () => Response.json(wrap([{ beginTimeSeconds: 1, count: 2 }])));
    await expect(new NewRelicReadClient(key, "eu").nrqlSeries(42, "SELECT count(*) FROM Transaction", from, to, fetchMock as unknown as typeof fetch)).resolves.toEqual([2]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.eu.newrelic.com/graphql");
    const body = JSON.parse(String(init.body));
    expect(body.variables).toEqual({ id: 42, q: `SELECT count(*) FROM Transaction SINCE ${from.getTime()} UNTIL ${to.getTime()} TIMESERIES 1 minute` });
    expect((init.headers as Record<string, string>)["api-key"]).toBe(key);
  });
  it("turns GraphQL errors into a failed query, never a series", async () => {
    const fetchMock = vi.fn(async () => Response.json({ errors: [{ message: "bad" }] }));
    await expect(new NewRelicReadClient(key, "us").nrqlSeries(1, "SELECT count(*) FROM X", from, to, fetchMock as unknown as typeof fetch)).rejects.toThrow("newrelic_query_failed");
  });
});

describe("Dynatrace metric series (round 19)", () => {
  it("reads one series and drops null points", () => {
    expect(parseMetricSeries({ result: [{ data: [{ values: [1, null, 3] }] }] })).toEqual([1, 3]);
    expect(() => parseMetricSeries({ result: [{ data: [{ values: [] }, { values: [] }] }] })).toThrow("metric_series_count:2");
    expect(() => parseMetricSeries({ result: [] })).toThrow("metric_series_count:0");
    expect(() => parseMetricSeries({})).toThrow("dynatrace_response_invalid");
  });
  it("sends a read-only metrics query a minute", async () => {
    const fetchMock = vi.fn(async () => Response.json({ result: [{ data: [{ values: [5] }] }] }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(new DynatraceReadClient("https://abc.live.dynatrace.com", "dt0c01.ABCDEFGHIJKLMNOPQRSTUV").metricSeries("builtin:service.errors.total.rate:avg", from, to)).resolves.toEqual([5]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("https://abc.live.dynatrace.com/api/v2/metrics/query?metricSelector=builtin%3Aservice.errors.total.rate%3Aavg&from=");
    expect(url).toContain("resolution=1m");
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>).authorization).toBe("Api-Token dt0c01.ABCDEFGHIJKLMNOPQRSTUV");
  });
});
