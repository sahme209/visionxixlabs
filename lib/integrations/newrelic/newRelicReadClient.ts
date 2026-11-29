import "server-only";

import { boundedText, getJson, isRecord } from "../readOnlyHttp";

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
}
