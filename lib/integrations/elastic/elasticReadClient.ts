import "server-only";

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { unsafeAddress } from "@/lib/integrations/airflow/airflowClient";
import { boundedText, getJson, isRecord } from "../readOnlyHttp";

/**
 * Elastic (Kibana alerting) read-only client: rule states, counted in release verification.
 * GET {kibana}/api/alerting/rules/_find?per_page=100 with an API key ("Authorization: ApiKey …"), optionally
 * only rules with one tag. An enabled rule whose execution status is active counts as alerting, warning as
 * warning, error/unknown as no data. Only the first 100 rules are read. Never creates, mutes, snoozes or
 * disables rules. Public HTTPS hosts only. Rule-state responses were checked against a real Elastic Serverless
 * project (2026-12-03); the API-key request itself has not yet been run against a real deployment.
 */
export interface ElasticRule { id: string; name: string; enabled: boolean; status: string }

export async function validateKibanaUrl(value: string): Promise<string> {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("elastic_url_invalid"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("elastic_https_url_required");
  const raw = value.match(/^https:\/\/[^\\/?#\s]+([^?#\s]*)$/i);
  if (!raw || !/^(?:\/|\/s\/[a-z0-9_-]{1,64}\/?)?$/.test(raw[1])) throw new Error("elastic_base_url_invalid");
  const hostname = url.hostname.toLowerCase();
  if (hostname === "localhost" || /\.(localhost|local|internal|svc)$/.test(hostname)) throw new Error("elastic_private_host_blocked");
  const addresses = isIP(hostname) ? [{ address: hostname }] : await lookup(hostname, { all: true, verbatim: true });
  if (addresses.length === 0 || addresses.some(({ address }) => unsafeAddress(address))) throw new Error("elastic_private_host_blocked");
  return `${url.origin}${raw[1].replace(/\/$/, "")}`;
}

export const validElasticTag = (v: string) => /^[A-Za-z0-9 ._:/-]{1,100}$/.test(v);

export function parseRules(body: unknown): ElasticRule[] {
  if (!isRecord(body) || !Array.isArray(body.data) || body.data.length > 100) throw new Error("elastic_response_invalid");
  return body.data.filter(isRecord).flatMap((r) => {
    const id = boundedText(r.id, 64), name = boundedText(r.name, 256);
    if (!id || !/^[A-Za-z0-9_-]+$/.test(id) || !name) return [];
    const s = isRecord(r.execution_status) ? boundedText(r.execution_status.status, 20) : null;
    return [{ id, name, enabled: r.enabled === true, status: s ?? "unknown" }];
  });
}

export const summarizeRules = (rules: readonly ElasticRule[]) => {
  const on = rules.filter((r) => r.enabled);
  const alerting = on.filter((r) => r.status === "active").length;
  const warning = on.filter((r) => r.status === "warning").length;
  const noData = on.filter((r) => r.status === "error" || r.status === "unknown").length;
  return { alerting, warning, ok: on.length - alerting - warning - noData, noData };
};

export class ElasticReadClient {
  constructor(private readonly baseUrl: string, private readonly apiKey: string, private readonly tag: string | null) {
    if (!/^[A-Za-z0-9+/=_-]{20,400}$/.test(apiKey)) throw new Error("elastic_api_key_invalid");
    if (tag !== null && !validElasticTag(tag)) throw new Error("elastic_tag_invalid");
  }
  async listRules(): Promise<ElasticRule[]> {
    const q = new URLSearchParams({ per_page: "100", ...(this.tag ? { filter: `alert.attributes.tags:"${this.tag}"` } : {}) });
    return parseRules(await getJson(`${this.baseUrl}/api/alerting/rules/_find?${q}`, { authorization: `ApiKey ${this.apiKey}` }, "elastic"));
  }
}
