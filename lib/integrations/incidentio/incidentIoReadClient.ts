import "server-only";
import { boundedText, getJson, isoTime, isRecord, providerLink } from "../readOnlyHttp";

/**
 * incident.io read-only client: live (active) incidents, shown as deployment-time context.
 * GET https://api.incident.io/v2/incidents?status_category[one_of]=live with a read-only API key.
 * Never declares, updates or resolves incidents. Live acceptance with a real account is pending.
 */
export interface IncidentIoIncident { id: string; name: string; reference: string | null; severity: string | null; createdAt: string | null; url: string | null }

export class IncidentIoReadClient {
  constructor(private readonly apiKey: string) {
    if (!/^[A-Za-z0-9_-]{16,200}$/.test(apiKey)) throw new Error("incidentio_api_key_invalid");
  }
  async listLiveIncidents(): Promise<IncidentIoIncident[]> {
    const body = await getJson("https://api.incident.io/v2/incidents?page_size=250&status_category%5Bone_of%5D=live", { authorization: `Bearer ${this.apiKey}` }, "incidentio");
    return parseIncidentIo(body);
  }
}

export function parseIncidentIo(body: unknown): IncidentIoIncident[] {
  if (!isRecord(body) || !Array.isArray(body.incidents) || body.incidents.length > 250) throw new Error("incidentio_response_invalid");
  return body.incidents.filter(isRecord).flatMap((i) => {
    const id = boundedText(i.id, 64), name = boundedText(i.name, 512);
    if (!id || !/^[A-Za-z0-9_-]+$/.test(id) || !name) return [];
    const severity = isRecord(i.severity) ? boundedText(i.severity.name, 64) : null;
    return [{ id, name, reference: boundedText(i.reference, 32), severity, createdAt: isoTime(i.created_at), url: providerLink(i.permalink, "incident.io") }];
  });
}
