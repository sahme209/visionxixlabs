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

export class PrometheusReadClient {
  constructor(private readonly baseUrl: string, private readonly auth: { token: string; user?: string }, private readonly matcher: { name: string; value: string } | null = null) {
    if (!auth.token || auth.token.length > 2048) throw new Error("prometheus_token_invalid");
  }
  async listAlerts(): Promise<PrometheusAlert[]> {
    const authorization = this.auth.user ? `Basic ${Buffer.from(`${this.auth.user}:${this.auth.token}`).toString("base64")}` : `Bearer ${this.auth.token}`;
    return parseAlerts(await getJson(`${this.baseUrl}/api/v1/alerts`, { authorization }, "prometheus"), this.matcher);
  }
}
