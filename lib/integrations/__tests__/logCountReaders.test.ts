import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { DatadogReadClient, parseLogCounts } from "../datadog/datadogReadClient";
import { parseLogsInsightsCounts, readCloudWatchLogCounts } from "../cloudalarms/cloudAlarmsReadClient";

const from = new Date("2026-12-09T10:00:00Z"), to = new Date("2026-12-09T10:30:00Z");
afterEach(() => vi.unstubAllGlobals());

describe("Datadog log counts", () => {
  it("reads the per-minute counts of one bucket; no bucket means no matching logs", () => {
    expect(parseLogCounts({ data: { buckets: [{ by: {}, computes: { c0: [{ time: "2026-12-09T10:01:00Z", value: 3 }, { time: "bad", value: 1 }, { time: "2026-12-09T10:02:00Z", value: null }] } }] }, meta: { status: "done" } }))
      .toEqual([{ at: new Date("2026-12-09T10:01:00Z"), count: 3 }]);
    expect(parseLogCounts({ data: { buckets: [] }, meta: { status: "done" } })).toEqual([]);
  });
  it("never reads an unfinished search as zero", () => {
    expect(() => parseLogCounts({ data: { buckets: [] }, meta: { status: "timeout" } })).toThrow("datadog_logs_incomplete");
    expect(() => parseLogCounts({ data: { buckets: [{}, {}] } })).toThrow("metric_series_count:2");
    expect(() => parseLogCounts({ errors: ["x"] })).toThrow("datadog_response_invalid");
  });
  it("posts a count-only aggregate to the fixed Datadog host", async () => {
    const fetchMock = vi.fn(async () => Response.json({ data: { buckets: [{ computes: { c0: [{ time: "2026-12-09T10:05:00Z", value: 2 }] } }] }, meta: { status: "done" } }));
    await expect(new DatadogReadClient("datadoghq.eu", "a".repeat(32), "b".repeat(40)).countLogs("service:checkout status:error", from, to, fetchMock as never)).resolves.toEqual([{ at: new Date("2026-12-09T10:05:00Z"), count: 2 }]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.datadoghq.eu/api/v2/logs/analytics/aggregate");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(JSON.parse(init.body as string)).toEqual({ compute: [{ aggregation: "count", type: "timeseries", interval: "1m" }], filter: { query: "service:checkout status:error", from: from.toISOString(), to: to.toISOString(), indexes: ["*"] } });
  });
  it("says when Datadog refused", async () => {
    const fetchMock = vi.fn(async () => new Response("no", { status: 403 }));
    await expect(new DatadogReadClient("datadoghq.com", "a".repeat(32), "b".repeat(40)).countLogs("x", from, to, fetchMock as never)).rejects.toThrow("datadog_api_failed:403");
  });
});

describe("CloudWatch Logs Insights counts", () => {
  const sts = () => vi.fn(async () => new Response("<AccessKeyId>AK</AccessKeyId><SecretAccessKey>SK</SecretAccessKey><SessionToken>ST</SessionToken>"));
  const input = { organizationId: "org1", region: "us-east-2", roleArn: "arn:aws:iam::123456789012:role/v19", logGroups: ["/aws/lambda/checkout"], commands: "filter @message like /ERROR/", from, to, now: to };
  const base = { fetchImpl: sts() as never, sign: async () => "t", describeAlarms: vi.fn() };
  it("appends its own count and reads per-minute rows", async () => {
    const logsInsights = vi.fn(async () => [[{ field: "bin(1m)", value: "2026-12-09 10:03:00.000" }, { field: "v19_count", value: "4" }]]);
    await expect(readCloudWatchLogCounts(input, { ...base, fetchImpl: sts() as never, logsInsights })).resolves.toEqual([{ at: new Date("2026-12-09T10:03:00Z"), count: 4 }]);
    expect(logsInsights).toHaveBeenCalledWith({ region: "us-east-2", logGroups: ["/aws/lambda/checkout"], queryString: "filter @message like /ERROR/ | stats count(*) as v19_count by bin(1m)", from, to, credentials: { accessKeyId: "AK", secretAccessKey: "SK", sessionToken: "ST" } });
  });
  it("refuses malformed rows, unfinished queries and says when AWS refused", async () => {
    expect(() => parseLogsInsightsCounts([[{ field: "bin(1m)", value: "yesterday" }, { field: "v19_count", value: "1" }]])).toThrow("cloudwatch_response_invalid");
    await expect(readCloudWatchLogCounts(input, { ...base, fetchImpl: sts() as never, logsInsights: async () => { throw new Error("cloudwatch_logs_incomplete"); } })).rejects.toThrow("cloudwatch_logs_incomplete");
    await expect(readCloudWatchLogCounts(input, { ...base, fetchImpl: sts() as never, logsInsights: async () => { throw Object.assign(new Error("denied"), { $metadata: { httpStatusCode: 400 } }); } })).rejects.toThrow("cloudwatch_api_failed:400");
    await expect(readCloudWatchLogCounts({ ...input, logGroups: [] }, { ...base, logsInsights: vi.fn() })).rejects.toThrow("cloudwatch_query_invalid");
  });
});
