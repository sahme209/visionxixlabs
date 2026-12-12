import "server-only";

import { boundedText, getJson, isRecord, READ_ONLY_MAX_BYTES } from "../readOnlyHttp";

/**
 * New Relic read-only client: open alert violations, counted in release verification.
 * GET https://api.newrelic.com/v2/alerts_violations.json?only_open=true (EU: api.eu.newrelic.com)
 * with a User API key. Never acknowledges, closes or changes alerts. The host is fixed by region.
 * Live acceptance with a real account is pending.
 */
export interface NewRelicViolation { id: string; label: string; priority: string | null; policy: string | null }

const HOST = { us: "https://api.newrelic.com", eu: "https://api.eu.newrelic.com" } as const;

export function parseViolations(body: unknown): NewRelicViolation[] {
  if (!isRecord(body) || !Array.isArray(body.violations) || body.violations.length > 1000) throw new Error("newrelic_response_invalid");
  return body.violations.filter(isRecord).flatMap((v) => {
    const id = typeof v.id === "number" && Number.isSafeInteger(v.id) ? String(v.id) : boundedText(v.id, 40);
    const label = boundedText(v.label, 512) ?? boundedText(v.condition_name, 512);
    if (!id || !/^[0-9A-Za-z_-]+$/.test(id) || !label || (v.closed_at !== undefined && v.closed_at !== null)) return [];
    return [{ id, label, priority: boundedText(v.priority, 40), policy: boundedText(v.policy_name, 256) }];
  });
}

/** Open violations count as alerting monitors in release verification. */
export const summarizeViolations = (v: readonly NewRelicViolation[]) => ({ alerting: v.length, warning: 0, ok: 0, noData: 0 });

export class NewRelicReadClient {
  constructor(private readonly apiKey: string, private readonly region: "us" | "eu") {
    if (!/^NRAK-[A-Z0-9]{20,64}$/.test(apiKey)) throw new Error("newrelic_api_key_invalid");
  }
  async listOpenViolations(): Promise<NewRelicViolation[]> {
    return parseViolations(await getJson(`${HOST[this.region]}/v2/alerts_violations.json?only_open=true`, { "api-key": this.apiKey }, "newrelic"));
  }

  /**
   * One NRQL series a minute over a window, for V19 Watch metric checks. NerdGraph (POST /graphql) runs a read query;
   * V19 adds SINCE, UNTIL and TIMESERIES 1 minute itself. Without an account ID the key must see exactly one account.
   */
  async nrqlSeries(accountId: number | null, nrql: string, from: Date, to: Date, fetchImpl: typeof fetch = fetch): Promise<number[]> {
    if (!nrql || nrql.length > 1000) throw new Error("newrelic_query_invalid");
    const account = accountId ?? onlyAccount(await this.graphql("{ actor { accounts { id } } }", {}, fetchImpl));
    const query = `${nrql} SINCE ${from.getTime()} UNTIL ${to.getTime()} TIMESERIES 1 minute`;
    const body = await this.graphql("query($id: Int!, $q: Nrql!) { actor { account(id: $id) { nrql(query: $q, timeout: 20) { results } } } }", { id: account, q: query }, fetchImpl);
    return parseNrqlSeries(body);
  }

  private async graphql(query: string, variables: Record<string, unknown>, fetchImpl: typeof fetch): Promise<unknown> {
    const res = await fetchImpl(`${HOST[this.region]}/graphql`, { method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(25_000), headers: { accept: "application/json", "content-type": "application/json", "api-key": this.apiKey }, body: JSON.stringify({ query, variables }) });
    if (!res.ok) throw new Error(`newrelic_api_failed:${res.status}`);
    const text = await res.text();
    if (text.length > READ_ONLY_MAX_BYTES) throw new Error("newrelic_response_too_large");
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { throw new Error("newrelic_response_invalid"); }
    if (isRecord(parsed) && Array.isArray(parsed.errors) && parsed.errors.length > 0) throw new Error("newrelic_query_failed");
    return parsed;
  }
}

/** The single account the key can see; several (or none) means the check must name one. */
export function onlyAccount(body: unknown): number {
  const accounts = isRecord(body) && isRecord(body.data) && isRecord(body.data.actor) && Array.isArray(body.data.actor.accounts) ? body.data.actor.accounts : null;
  if (!accounts) throw new Error("newrelic_response_invalid");
  const ids = accounts.filter(isRecord).map((a) => a.id).filter((id): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0);
  if (ids.length !== 1) throw new Error("newrelic_account_required");
  return ids[0];
}

const TIME_KEYS = new Set(["beginTimeSeconds", "endTimeSeconds"]);
/** A bucket's value: a number, or an object holding exactly one number (percentile(x, 95) answers {"95": 123}). */
const bucketValue = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (isRecord(v)) { const nums = Object.values(v).filter((x): x is number => typeof x === "number" && Number.isFinite(x)); return Object.keys(v).length === 1 && nums.length === 1 ? nums[0] : null; }
  return null;
};

/**
 * The one series of a TIMESERIES NRQL answer. Each bucket must hold exactly one value besides its times; FACET or
 * several selected values are refused (metric_series_count:<n>), empty buckets (null) are dropped, never read as 0.
 */
export function parseNrqlSeries(body: unknown): number[] {
  const nrql = isRecord(body) && isRecord(body.data) && isRecord(body.data.actor) && isRecord(body.data.actor.account) && isRecord(body.data.actor.account.nrql) ? body.data.actor.account.nrql : null;
  if (!nrql || !Array.isArray(nrql.results)) throw new Error("newrelic_response_invalid");
  const out: number[] = [];
  for (const bucket of nrql.results.slice(0, 5_000)) {
    if (!isRecord(bucket)) continue;
    if ("facet" in bucket) throw new Error("metric_series_count:2");
    const keys = Object.keys(bucket).filter((k) => !TIME_KEYS.has(k));
    if (keys.length !== 1) throw new Error(`metric_series_count:${Math.min(keys.length, 9999)}`);
    const v = bucketValue(bucket[keys[0]]);
    if (v !== null) out.push(v);
  }
  return out;
}
