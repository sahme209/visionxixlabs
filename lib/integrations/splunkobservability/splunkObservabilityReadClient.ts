import "server-only";

import { boundedText, getJson, isRecord } from "../readOnlyHttp";

/**
 * Splunk Observability Cloud (SignalFx) read-only client: active detector incidents, counted in release
 * verification. GET https://api.{realm}.signalfx.com/v2/incident?includeResolved=false with an API access
 * token in X-SF-Token. Critical and Major incidents count as alerting; Minor, Warning and Info as warning.
 * Never creates, mutes or clears incidents or detectors. Live acceptance with a real org is pending.
 */
export const SPLUNK_REALMS = ["us0", "us1", "us2", "eu0", "eu1", "eu2", "jp0", "au0", "sg0"] as const;
export type SplunkRealm = (typeof SPLUNK_REALMS)[number];
export interface SplunkIncident { id: string; detector: string | null; severity: string }

export function parseSplunkIncidents(body: unknown): SplunkIncident[] {
  if (!Array.isArray(body) || body.length > 5000) throw new Error("splunkobs_response_invalid");
  return body.filter(isRecord).flatMap((i) => {
    const id = boundedText(i.incidentId, 64);
    if (!id || !/^[A-Za-z0-9_-]+$/.test(id) || i.active === false) return [];
    return [{ id, detector: boundedText(i.detectorName, 256), severity: boundedText(i.severity, 20) ?? "Unknown" }];
  });
}

export const summarizeSplunkIncidents = (incidents: readonly SplunkIncident[]) => {
  const alerting = incidents.filter((i) => i.severity === "Critical" || i.severity === "Major").length;
  return { alerting, warning: incidents.length - alerting, ok: 0, noData: 0 };
};

export class SplunkObservabilityReadClient {
  constructor(private readonly token: string, private readonly realm: SplunkRealm) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw new Error("splunkobs_token_invalid");
    if (!(SPLUNK_REALMS as readonly string[]).includes(realm)) throw new Error("splunkobs_realm_invalid");
  }
  async listActiveIncidents(): Promise<SplunkIncident[]> {
    return parseSplunkIncidents(await getJson(`https://api.${this.realm}.signalfx.com/v2/incident?includeResolved=false&limit=1000`, { "x-sf-token": this.token }, "splunkobs"));
  }
}
