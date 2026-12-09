import "server-only";

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { unsafeAddress } from "@/lib/integrations/airflow/airflowClient";
import { boundedText, getJson, isRecord } from "../readOnlyHttp";

/**
 * Prometheus-compatible alerts reader: Prometheus, Grafana Cloud / Mimir, Thanos and VictoriaMetrics all
 * serve GET /api/v1/alerts. Read-only: V19 never silences, acknowledges or edits rules. Public HTTPS hosts
 * only. Grafana Cloud uses basic auth (instance id + token); others usually a bearer token.
 */
export interface PrometheusAlert { name: string; state: "firing" | "pending"; severity: string | null; labels: Record<string, string> }

export async function validatePrometheusBaseUrl(value: string): Promise<string> {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("prometheus_url_invalid"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("prometheus_https_url_required");
  const raw = value.match(/^https:\/\/[^\\/?#\s]+([^?#\s]*)$/i);
  if (!raw || !/^(?:\/[A-Za-z0-9_-]+)*\/?$/.test(raw[1]) || raw[1].split("/").length > 6) throw new Error("prometheus_base_url_invalid");
  const hostname = url.hostname.toLowerCase();
  if (hostname === "localhost" || /\.(localhost|local|internal|svc)$/.test(hostname)) throw new Error("prometheus_private_host_blocked");
  const addresses = isIP(hostname) ? [{ address: hostname }] : await lookup(hostname, { all: true, verbatim: true });
  if (addresses.length === 0 || addresses.some(({ address }) => unsafeAddress(address))) throw new Error("prometheus_private_host_blocked");
  return `${url.origin}${raw[1].replace(/\/$/, "")}`;
}

/** "service=checkout" style filter; only alerts carrying that exact label value count. */
export function parseLabelMatcher(v: string | undefined): { name: string; value: string } | null {
  if (!v) return null;
  const m = /^([a-zA-Z_][a-zA-Z0-9_]{0,63})=([A-Za-z0-9_.:/-]{1,128})$/.exec(v);
  if (!m) throw new Error("prometheus_label_invalid");
  return { name: m[1], value: m[2] };
}

export function parseAlerts(body: unknown, matcher: { name: string; value: string } | null): PrometheusAlert[] {
  if (!isRecord(body) || body.status !== "success" || !isRecord(body.data) || !Array.isArray(body.data.alerts) || body.data.alerts.length > 10_000) throw new Error("prometheus_response_invalid");
  return body.data.alerts.filter(isRecord).flatMap((a) => {
    const labels: Record<string, string> = {};
    if (isRecord(a.labels)) for (const [k, v] of Object.entries(a.labels).slice(0, 50)) { const t = boundedText(v, 256); if (t && /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(k)) labels[k] = t; }
    const state: PrometheusAlert["state"] | null = a.state === "firing" || a.state === "pending" ? a.state : null;
    const name = labels.alertname ?? null;
    if (!state || !name) return [];
    if (matcher && labels[matcher.name] !== matcher.value) return [];
    return [{ name, state, severity: labels.severity ?? null, labels }];
  }).slice(0, 1000);
}

/** Firing alerts count as alerting and pending ones as warning, in the same shape as Datadog monitors. */
export function summarizeAlerts(alerts: readonly PrometheusAlert[]): { alerting: number; warning: number; ok: number; noData: number } {
  return { alerting: alerts.filter((a) => a.state === "firing").length, warning: alerts.filter((a) => a.state === "pending").length, ok: 0, noData: 0 };
}

/**
 * One series from a range query (GET /api/v1/query_range, read-only), for V19 Watch metric checks. More or fewer than
 * one series is refused (metric_series_count:<n>) so V19 never guesses which line to compare; NaN and Inf are dropped.
 */
export function parseRangeSeries(body: unknown): number[] {
  if (!isRecord(body) || body.status !== "success" || !isRecord(body.data) || body.data.resultType !== "matrix" || !Array.isArray(body.data.result)) throw new Error("prometheus_response_invalid");
  if (body.data.result.length !== 1) throw new Error(`metric_series_count:${Math.min(body.data.result.length, 9999)}`);
  const series = body.data.result[0];
  if (!isRecord(series) || !Array.isArray(series.values)) throw new Error("prometheus_response_invalid");
  return series.values.slice(0, 5_000).flatMap((p) => (Array.isArray(p) && typeof p[1] === "string" && Number.isFinite(Number(p[1])) ? [Number(p[1])] : []));
}

/** Seconds between points: one a minute, coarser for long windows so a query never asks for more than about 250 points. */
export const rangeStepSeconds = (from: Date, to: Date) => Math.max(60, Math.ceil((to.getTime() - from.getTime()) / 1000 / 250 / 60) * 60);

export class PrometheusReadClient {
  constructor(private readonly baseUrl: string, private readonly auth: { token: string; user?: string }, private readonly matcher: { name: string; value: string } | null = null) {
    if (!auth.token || auth.token.length > 2048) throw new Error("prometheus_token_invalid");
  }
  async listAlerts(): Promise<PrometheusAlert[]> {
    return parseAlerts(await getJson(`${this.baseUrl}/api/v1/alerts`, { authorization: this.authorization() }, "prometheus"), this.matcher);
  }
  async queryRange(query: string, from: Date, to: Date): Promise<number[]> {
    if (!query || query.length > 1000) throw new Error("prometheus_query_invalid");
    const q = new URLSearchParams({ query, start: String(Math.floor(from.getTime() / 1000)), end: String(Math.floor(to.getTime() / 1000)), step: String(rangeStepSeconds(from, to)) });
    return parseRangeSeries(await getJson(`${this.baseUrl}/api/v1/query_range?${q}`, { authorization: this.authorization() }, "prometheus"));
  }
  private authorization(): string {
    return this.auth.user ? `Basic ${Buffer.from(`${this.auth.user}:${this.auth.token}`).toString("base64")}` : `Bearer ${this.auth.token}`;
  }
}
