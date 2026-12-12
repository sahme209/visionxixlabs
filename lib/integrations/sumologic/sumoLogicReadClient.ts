import "server-only";
import { boundedText, getJson, isRecord } from "../readOnlyHttp";

/**
 * Sumo Logic read-only client: monitors and their current status, shown as a release signal.
 * GET https://<deployment API host>/api/v1/monitors/search with an access ID and key (basic auth) whose role
 * can only view monitors. Only monitors whose name contains the chosen text are read (up to 100).
 * Critical counts as alerting, Warning as warning, Normal as ok and MissingData (or anything else) as no data.
 * Never changes, disables or mutes monitors. Built to Sumo Logic's published API; live acceptance pending.
 */
export type SumoStatus = "Critical" | "Warning" | "Normal" | "MissingData";
export interface SumoMonitor { id: string; name: string; status: SumoStatus }
/** Sumo Logic deployments and their fixed API hosts. */
export const SUMO_DEPLOYMENTS: Readonly<Record<string, string>> = Object.freeze({
  us1: "api.sumologic.com", us2: "api.us2.sumologic.com", eu: "api.eu.sumologic.com", de: "api.de.sumologic.com",
  au: "api.au.sumologic.com", ca: "api.ca.sumologic.com", jp: "api.jp.sumologic.com", in: "api.in.sumologic.com",
  kr: "api.kr.sumologic.com", ch: "api.ch.sumologic.com", fed: "api.fed.sumologic.com",
});
const RANK: SumoStatus[] = ["Critical", "Warning", "MissingData", "Normal"];

export function parseSumoMonitors(body: unknown): SumoMonitor[] {
  if (!Array.isArray(body) || body.length > 200) throw new Error("sumologic_response_invalid");
  return body.filter(isRecord).flatMap((row) => {
    const m = isRecord(row.item) ? row.item : row;
    if (m.contentType !== undefined && m.contentType !== "Monitor") return [];
    const id = typeof m.id === "string" && /^[A-Za-z0-9]{1,32}$/.test(m.id) ? m.id : null;
    const name = boundedText(m.name, 256);
    if (!id || !name || m.isDisabled === true) return [];
    const statuses = Array.isArray(m.status) ? m.status.filter((s): s is string => typeof s === "string") : [];
    const status = RANK.find((r) => statuses.includes(r)) ?? "MissingData";
    return [{ id, name, status }];
  });
}

export class SumoLogicReadClient {
  private readonly host: string;
  constructor(deployment: string, private readonly accessId: string, private readonly accessKey: string, private readonly nameContains: string) {
    const host = SUMO_DEPLOYMENTS[deployment];
    if (!host) throw new Error("sumologic_deployment_invalid");
    this.host = host;
    if (!/^[A-Za-z0-9]{8,40}$/.test(accessId) || !/^[A-Za-z0-9]{20,128}$/.test(accessKey)) throw new Error("sumologic_credentials_invalid");
    if (!/^[A-Za-z0-9 _.:/-]{1,100}$/.test(nameContains)) throw new Error("sumologic_filter_invalid");
  }
  async listMonitors(): Promise<SumoMonitor[]> {
    const q = new URLSearchParams({ query: `name:*${this.nameContains}*`, limit: "100" });
    const auth = Buffer.from(`${this.accessId}:${this.accessKey}`).toString("base64");
    return parseSumoMonitors(await getJson(`https://${this.host}/api/v1/monitors/search?${q}`, { authorization: `Basic ${auth}` }, "sumologic"));
  }
}

export function summarizeSumoMonitors(ms: SumoMonitor[]): { alerting: number; warning: number; ok: number; noData: number } {
  return { alerting: ms.filter((m) => m.status === "Critical").length, warning: ms.filter((m) => m.status === "Warning").length, ok: ms.filter((m) => m.status === "Normal").length, noData: ms.filter((m) => m.status === "MissingData").length };
}
