import "server-only";
import { boundedText, getJson, isRecord } from "../readOnlyHttp";

/**
 * Atlassian Statuspage read-only client: the component states of one public status page (a vendor you depend
 * on, or your own), shown as a release signal. GET https://<page>.statuspage.io/api/v2/components.json needs no
 * key. Only pages hosted on statuspage.io are read (a custom domain is not followed). major_outage counts as
 * alerting; partial_outage, degraded_performance and under_maintenance as warning; operational as ok.
 * Built to the published Statuspage API; live acceptance pending. Never posts or changes anything.
 */
export interface StatuspageComponent { name: string; status: string }
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function parseStatuspage(body: unknown): StatuspageComponent[] {
  if (!isRecord(body) || !Array.isArray(body.components) || body.components.length > 500) throw new Error("statuspage_response_invalid");
  return body.components.filter(isRecord).flatMap((c) => {
    const name = boundedText(c.name, 200), status = boundedText(c.status, 40);
    if (!name || !status || c.group === true) return [];
    return [{ name, status }];
  });
}

export class StatuspageReadClient {
  constructor(private readonly page: string) {
    if (!SLUG.test(page)) throw new Error("statuspage_page_invalid");
  }
  async listComponents(): Promise<StatuspageComponent[]> {
    return parseStatuspage(await getJson(`https://${this.page}.statuspage.io/api/v2/components.json`, {}, "statuspage"));
  }
}

export function summarizeStatuspage(cs: StatuspageComponent[]): { alerting: number; warning: number; ok: number; noData: number } {
  const n = (f: (s: string) => boolean) => cs.filter((c) => f(c.status)).length;
  return { alerting: n((s) => s === "major_outage"), warning: n((s) => s === "partial_outage" || s === "degraded_performance" || s === "under_maintenance"), ok: n((s) => s === "operational"), noData: n((s) => !["major_outage", "partial_outage", "degraded_performance", "under_maintenance", "operational"].includes(s)) };
}
