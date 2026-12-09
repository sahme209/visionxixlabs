import "server-only";
import { boundedText, getJson, isRecord, READ_ONLY_MAX_BYTES } from "../readOnlyHttp";

/**
 * Datadog read-only client: monitor states for monitors carrying a tag (for example service:checkout),
 * so V19 can show whether a release's service is alerting. Never mutes, edits or resolves monitors.
 * Uses an API key plus an application key scoped to monitors_read. Live acceptance pending.
 */
export const DATADOG_SITES = ["datadoghq.com", "us3.datadoghq.com", "us5.datadoghq.com", "datadoghq.eu", "ap1.datadoghq.com", "ddog-gov.com"] as const;
export type DatadogSite = (typeof DATADOG_SITES)[number];
export type DatadogState = "OK" | "Alert" | "Warn" | "No Data" | "Unknown";
export interface DatadogMonitor { id: number; name: string; state: DatadogState; priority: number | null; tags: string[] }
const TAG = /^[A-Za-z0-9_.:\/-]{1,100}$/;
const STATES = new Set(["OK", "Alert", "Warn", "No Data"]);

export class DatadogReadClient {
  constructor(private readonly site: DatadogSite, private readonly apiKey: string, private readonly appKey: string) {
    if (!DATADOG_SITES.includes(site)) throw new Error("datadog_site_invalid");
    if (!/^[0-9a-f]{32}$/i.test(apiKey) || !/^[0-9a-f]{40}$/i.test(appKey)) throw new Error("datadog_keys_invalid");
  }

  /** One series of a metric query over a window (see parseQuerySeries). */
  async querySeries(query: string, from: Date, to: Date): Promise<number[]> {
    if (!query || query.length > 1000) throw new Error("datadog_query_invalid");
    const q = new URLSearchParams({ from: String(Math.floor(from.getTime() / 1000)), to: String(Math.floor(to.getTime() / 1000)), query });
    return parseQuerySeries(await getJson(`https://api.${this.site}/api/v1/query?${q}`, { "dd-api-key": this.apiKey, "dd-application-key": this.appKey }, "datadog"));
  }

  /**
   * Matching log lines a minute over a window (POST /api/v2/logs/analytics/aggregate, a read: it counts, never writes).
   * The application key needs logs_read_data. Minutes with no matching logs are simply absent (see parseLogCounts).
   */
  async countLogs(query: string, from: Date, to: Date, fetchImpl: typeof fetch = fetch): Promise<Array<{ at: Date; count: number }>> {
    if (!query || query.length > 1000) throw new Error("datadog_query_invalid");
    const body = JSON.stringify({ compute: [{ aggregation: "count", type: "timeseries", interval: "1m" }], filter: { query, from: from.toISOString(), to: to.toISOString(), indexes: ["*"] } });
    const res = await fetchImpl(`https://api.${this.site}/api/v2/logs/analytics/aggregate`, { method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20_000), headers: { accept: "application/json", "content-type": "application/json", "dd-api-key": this.apiKey, "dd-application-key": this.appKey }, body });
    if (!res.ok) throw new Error(`datadog_api_failed:${res.status}`);
    const text = await res.text();
    if (text.length > READ_ONLY_MAX_BYTES) throw new Error("datadog_response_too_large");
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { throw new Error("datadog_response_invalid"); }
    return parseLogCounts(parsed);
  }

  async monitorsTagged(tag: string): Promise<DatadogMonitor[]> {
    if (!TAG.test(tag)) throw new Error("datadog_tag_invalid");
    const q = new URLSearchParams({ monitor_tags: tag, page_size: "100", page: "0" });
    const body = await getJson(`https://api.${this.site}/api/v1/monitor?${q}`, { "dd-api-key": this.apiKey, "dd-application-key": this.appKey }, "datadog");
    if (!Array.isArray(body) || body.length > 100) throw new Error("datadog_response_invalid");
    return body.filter(isRecord).flatMap((m) => {
      const name = boundedText(m.name, 300);
      if (typeof m.id !== "number" || !Number.isSafeInteger(m.id) || !name) return [];
      return [{ id: m.id, name, state: STATES.has(m.overall_state as string) ? (m.overall_state as DatadogState) : "Unknown", priority: typeof m.priority === "number" && m.priority >= 1 && m.priority <= 5 ? m.priority : null, tags: Array.isArray(m.tags) ? m.tags.filter((t): t is string => typeof t === "string" && TAG.test(t)).slice(0, 30) : [] }];
    });
  }
}

/**
 * One series from a metric query (GET /api/v1/query, read-only), for V19 Watch metric checks. The application key needs
 * the timeseries_query scope. More or fewer than one series is refused (metric_series_count:<n>); null points are dropped.
 */
export function parseQuerySeries(body: unknown): number[] {
  if (!isRecord(body) || body.status !== "ok" || !Array.isArray(body.series)) throw new Error("datadog_response_invalid");
  if (body.series.length !== 1) throw new Error(`metric_series_count:${Math.min(body.series.length, 9999)}`);
  const series = body.series[0];
  if (!isRecord(series) || !Array.isArray(series.pointlist)) throw new Error("datadog_response_invalid");
  return series.pointlist.slice(0, 5_000).flatMap((p) => (Array.isArray(p) && typeof p[1] === "number" && Number.isFinite(p[1]) ? [p[1]] : []));
}

/**
 * The per-minute counts of a logs aggregate with no group-by: one bucket whose c0 is a list of { time, value }.
 * A search Datadog didn't finish (meta.status other than "done") is refused, never read as zero.
 */
export function parseLogCounts(body: unknown): Array<{ at: Date; count: number }> {
  if (!isRecord(body) || !isRecord(body.data) || !Array.isArray(body.data.buckets)) throw new Error("datadog_response_invalid");
  if (isRecord(body.meta) && body.meta.status !== undefined && body.meta.status !== "done") throw new Error("datadog_logs_incomplete");
  if (body.data.buckets.length > 1) throw new Error(`metric_series_count:${Math.min(body.data.buckets.length, 9999)}`);
  const bucket = body.data.buckets[0];
  if (bucket === undefined) return [];
  if (!isRecord(bucket) || !isRecord(bucket.computes)) throw new Error("datadog_response_invalid");
  const points = bucket.computes.c0;
  if (!Array.isArray(points)) throw new Error("datadog_response_invalid");
  return points.slice(0, 5_000).flatMap((p) => {
    if (!isRecord(p) || typeof p.time !== "string" || typeof p.value !== "number" || !Number.isFinite(p.value)) return [];
    const at = Date.parse(p.time);
    return Number.isNaN(at) ? [] : [{ at: new Date(at), count: p.value }];
  });
}

/** Plain summary for a release check: alerting monitors first. */
export function summarizeMonitors(monitors: readonly DatadogMonitor[]): { alerting: number; warning: number; ok: number; noData: number } {
  return { alerting: monitors.filter((m) => m.state === "Alert").length, warning: monitors.filter((m) => m.state === "Warn").length, ok: monitors.filter((m) => m.state === "OK").length, noData: monitors.filter((m) => m.state === "No Data" || m.state === "Unknown").length };
}
