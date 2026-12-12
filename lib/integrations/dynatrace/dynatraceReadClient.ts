import "server-only";

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { unsafeAddress } from "@/lib/integrations/airflow/airflowClient";
import { boundedText, getJson, isRecord } from "../readOnlyHttp";

/**
 * Dynatrace read-only client: open problems (Problems API v2), counted in release verification.
 * GET {environment}/api/v2/problems?problemSelector=status("open") with an access token that has the
 * problems.read scope. Never closes, comments on or changes problems. Public HTTPS environments only.
 * Live acceptance with a real environment is pending.
 */
export interface DynatraceProblem { id: string; displayId: string | null; title: string; severity: string | null; impact: string | null }

export async function validateDynatraceEnvironmentUrl(value: string): Promise<string> {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("dynatrace_url_invalid"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("dynatrace_https_url_required");
  const raw = value.match(/^https:\/\/[^\\/?#\s]+([^?#\s]*)$/i);
  // SaaS is https://{id}.live.dynatrace.com; Managed is https://{host}/e/{environment-id}.
  if (!raw || !/^(?:\/e\/[A-Za-z0-9-]{1,64})?\/?$/.test(raw[1])) throw new Error("dynatrace_base_url_invalid");
  const hostname = url.hostname.toLowerCase();
  if (hostname === "localhost" || /\.(localhost|local|internal|svc)$/.test(hostname)) throw new Error("dynatrace_private_host_blocked");
  const addresses = isIP(hostname) ? [{ address: hostname }] : await lookup(hostname, { all: true, verbatim: true });
  if (addresses.length === 0 || addresses.some(({ address }) => unsafeAddress(address))) throw new Error("dynatrace_private_host_blocked");
  return `${url.origin}${raw[1].replace(/\/$/, "")}`;
}

export function parseProblems(body: unknown): DynatraceProblem[] {
  if (!isRecord(body) || !Array.isArray(body.problems) || body.problems.length > 500) throw new Error("dynatrace_response_invalid");
  return body.problems.filter(isRecord).flatMap((p) => {
    const id = boundedText(p.problemId, 128), title = boundedText(p.title, 512);
    if (!id || !/^[A-Za-z0-9_.:-]+$/.test(id) || !title || (typeof p.status === "string" && p.status !== "OPEN")) return [];
    return [{ id, displayId: boundedText(p.displayId, 32), title, severity: boundedText(p.severityLevel, 40), impact: boundedText(p.impactLevel, 40) }];
  });
}

/** Open problems count as alerting monitors in release verification. */
export const summarizeProblems = (problems: readonly DynatraceProblem[]) => ({ alerting: problems.length, warning: 0, ok: 0, noData: 0 });

export class DynatraceReadClient {
  constructor(private readonly baseUrl: string, private readonly token: string) {
    if (!/^[A-Za-z0-9._-]{20,300}$/.test(token)) throw new Error("dynatrace_token_invalid");
  }
  async listOpenProblems(): Promise<DynatraceProblem[]> {
    const q = new URLSearchParams({ problemSelector: 'status("open")', pageSize: "500" });
    return parseProblems(await getJson(`${this.baseUrl}/api/v2/problems?${q}`, { authorization: `Api-Token ${this.token}` }, "dynatrace"));
  }
  /** One series of a metric selector a minute over a window (Metrics API v2, read-only; the token needs metrics.read). */
  async metricSeries(selector: string, from: Date, to: Date): Promise<number[]> {
    if (!selector || selector.length > 1000) throw new Error("dynatrace_query_invalid");
    const q = new URLSearchParams({ metricSelector: selector, from: String(from.getTime()), to: String(to.getTime()), resolution: "1m" });
    return parseMetricSeries(await getJson(`${this.baseUrl}/api/v2/metrics/query?${q}`, { authorization: `Api-Token ${this.token}` }, "dynatrace"));
  }
}

/**
 * The one series of a Metrics API v2 answer: one metric, one dimension set. Anything else is refused
 * (metric_series_count:<n>, so the person adds a :splitBy() or a filter); null points are dropped, never read as 0.
 */
export function parseMetricSeries(body: unknown): number[] {
  if (!isRecord(body) || !Array.isArray(body.result)) throw new Error("dynatrace_response_invalid");
  if (body.result.length !== 1) throw new Error(`metric_series_count:${Math.min(body.result.length, 9999)}`);
  const metric = body.result[0];
  if (!isRecord(metric) || !Array.isArray(metric.data)) throw new Error("dynatrace_response_invalid");
  if (metric.data.length !== 1) throw new Error(`metric_series_count:${Math.min(metric.data.length, 9999)}`);
  const series = metric.data[0];
  if (!isRecord(series) || !Array.isArray(series.values)) throw new Error("dynatrace_response_invalid");
  return series.values.slice(0, 5_000).flatMap((v) => (typeof v === "number" && Number.isFinite(v) ? [v] : []));
}
