import "server-only";

import { boundedText, getJson, isoTime, isRecord } from "../readOnlyHttp";

/**
 * Splunk On-Call (formerly VictorOps) read-only client: open incidents, shown as deployment-time context.
 * GET https://api.victorops.com/api-public/v1/incidents with the X-VO-Api-Id and X-VO-Api-Key headers. An
 * incident is open when its phase is not RESOLVED. Never creates, acknowledges or resolves incidents.
 * Use a read-only API key. Live acceptance with a real account is pending.
 */
export interface SplunkOnCallIncident { number: string; title: string | null; phase: "UNACKED" | "ACKED"; startedAt: string | null }

export function parseSplunkOnCall(body: unknown): SplunkOnCallIncident[] {
  if (!isRecord(body) || !Array.isArray(body.incidents) || body.incidents.length > 5000) throw new Error("splunkoncall_response_invalid");
  return body.incidents.filter(isRecord).flatMap((i) => {
    const number = boundedText(String(i.incidentNumber ?? ""), 32);
    if (!number || !/^[0-9]+$/.test(number)) return [];
    if (i.currentPhase !== "UNACKED" && i.currentPhase !== "ACKED") return [];
    return [{ number, title: boundedText(i.entityDisplayName, 512), phase: i.currentPhase, startedAt: isoTime(i.startTime) }];
  });
}

export class SplunkOnCallReadClient {
  constructor(private readonly apiId: string, private readonly apiKey: string) {
    if (!/^[A-Za-z0-9]{6,40}$/.test(apiId)) throw new Error("splunkoncall_api_id_invalid");
    if (!/^[A-Za-z0-9-]{20,64}$/.test(apiKey)) throw new Error("splunkoncall_api_key_invalid");
  }
  async listOpenIncidents(): Promise<SplunkOnCallIncident[]> {
    return parseSplunkOnCall(await getJson("https://api.victorops.com/api-public/v1/incidents", { "x-vo-api-id": this.apiId, "x-vo-api-key": this.apiKey }, "splunkoncall"));
  }
}
