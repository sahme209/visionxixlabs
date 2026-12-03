import "server-only";

import { boundedText, getJson, isoTime, isRecord, providerLink } from "../readOnlyHttp";

/**
 * FireHydrant read-only client: active incidents, shown as deployment-time context.
 * GET https://api.firehydrant.io/v1/incidents?active=true&per_page=100 with a bot token. Only the first page
 * of 100 is read, so very busy accounts may show "100 or more". Incidents already at a resolved, retrospective
 * or closed milestone are not counted. Never declares, updates or resolves incidents. Live acceptance pending.
 */
export interface FireHydrantIncident { id: string; name: string; milestone: string | null; severity: string | null; startedAt: string | null; url: string | null }
const FINISHED = new Set(["resolved", "postmortem", "retrospective", "closed", "cancelled"]);

export function parseFireHydrant(body: unknown): FireHydrantIncident[] {
  if (!isRecord(body) || !Array.isArray(body.data) || body.data.length > 100) throw new Error("firehydrant_response_invalid");
  return body.data.filter(isRecord).flatMap((i) => {
    const id = boundedText(i.id, 64), name = boundedText(i.name, 512);
    if (!id || !/^[A-Za-z0-9-]+$/.test(id) || !name) return [];
    const milestone = boundedText(i.current_milestone, 40);
    if (milestone && FINISHED.has(milestone.toLowerCase())) return [];
    return [{ id, name, milestone, severity: boundedText(i.severity, 40), startedAt: isoTime(i.started_at) ?? isoTime(i.created_at), url: providerLink(i.incident_url, "firehydrant.io") ?? providerLink(i.incident_url, "firehydrant.com") }];
  });
}

export class FireHydrantReadClient {
  constructor(private readonly token: string) {
    if (!/^[A-Za-z0-9_.-]{20,300}$/.test(token)) throw new Error("firehydrant_token_invalid");
  }
  async listActiveIncidents(): Promise<FireHydrantIncident[]> {
    return parseFireHydrant(await getJson("https://api.firehydrant.io/v1/incidents?active=true&per_page=100", { authorization: `Bearer ${this.token}` }, "firehydrant"));
  }
}
