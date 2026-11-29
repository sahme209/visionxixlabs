import "server-only";
import { boundedText, getJson, isoTime, isRecord, providerLink } from "../readOnlyHttp";

/**
 * Rootly read-only client: open incidents, shown as deployment-time context.
 * GET https://api.rootly.com/v1/incidents (JSON:API) with a read-only API token. An incident is open when it
 * has no resolved or closed time and its status is not a finished one. Only the first page of 100 is read,
 * so very busy accounts may show "100 or more". Never creates, updates or resolves incidents.
 * Live acceptance with a real account is pending.
 */
export interface RootlyIncident { id: string; title: string; status: string | null; severity: string | null; createdAt: string | null; url: string | null }
const FINISHED = new Set(["resolved", "closed", "cancelled", "canceled", "completed"]);

export class RootlyReadClient {
  constructor(private readonly token: string) {
    if (!/^[A-Za-z0-9_.-]{16,300}$/.test(token)) throw new Error("rootly_token_invalid");
  }
  async listOpenIncidents(): Promise<RootlyIncident[]> {
    const body = await getJson("https://api.rootly.com/v1/incidents?page%5Bsize%5D=100", { authorization: `Bearer ${this.token}`, accept: "application/vnd.api+json" }, "rootly");
    return parseRootly(body);
  }
}

export function parseRootly(body: unknown): RootlyIncident[] {
  if (!isRecord(body) || !Array.isArray(body.data) || body.data.length > 100) throw new Error("rootly_response_invalid");
  return body.data.filter(isRecord).flatMap((d) => {
    const id = boundedText(d.id, 64), a = isRecord(d.attributes) ? d.attributes : null;
    const title = a ? boundedText(a.title, 512) : null;
    if (!id || !/^[A-Za-z0-9_-]+$/.test(id) || !a || !title) return [];
    const status = boundedText(a.status, 40);
    if (a.resolved_at || a.closed_at || (status && FINISHED.has(status.toLowerCase()))) return [];
    const sev = isRecord(a.severity) && isRecord(a.severity.data) && isRecord(a.severity.data.attributes) ? boundedText(a.severity.data.attributes.name, 64) : null;
    return [{ id, title, status, severity: sev, createdAt: isoTime(a.created_at), url: providerLink(a.url, "rootly.com") }];
  });
}
