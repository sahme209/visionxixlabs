import "server-only";

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { unsafeAddress } from "@/lib/integrations/airflow/airflowClient";
import { boundedText, getJson, isoTime, isRecord } from "../readOnlyHttp";

/**
 * Grafana IRM / OnCall read-only client: open alert groups, shown as deployment-time context.
 * GET {OnCall API URL}/api/v1/alert_groups/ with an OnCall API token in the Authorization header. A group is
 * open when its state is firing (what Grafana Cloud returns for a new group), new or acknowledged. Only the first page is read, so busy stacks may show a lower
 * bound. Never acknowledges, silences or resolves alert groups. Checked against a real Grafana Cloud stack on 2026-12-03.
 */
export interface GrafanaAlertGroup { id: string; title: string | null; state: "firing" | "new" | "acknowledged"; createdAt: string | null }

export async function validateOnCallApiUrl(value: string): Promise<string> {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("grafanaoncall_url_invalid"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("grafanaoncall_https_url_required");
  const raw = value.match(/^https:\/\/[^\\/?#\s]+([^?#\s]*)$/i);
  if (!raw || !/^(?:\/|\/[A-Za-z0-9_-]+\/?)?$/.test(raw[1])) throw new Error("grafanaoncall_base_url_invalid");
  const hostname = url.hostname.toLowerCase();
  if (hostname === "localhost" || /\.(localhost|local|internal|svc)$/.test(hostname)) throw new Error("grafanaoncall_private_host_blocked");
  const addresses = isIP(hostname) ? [{ address: hostname }] : await lookup(hostname, { all: true, verbatim: true });
  if (addresses.length === 0 || addresses.some(({ address }) => unsafeAddress(address))) throw new Error("grafanaoncall_private_host_blocked");
  return `${url.origin}${raw[1].replace(/\/$/, "")}`;
}

export function parseAlertGroups(body: unknown): GrafanaAlertGroup[] {
  if (!isRecord(body) || !Array.isArray(body.results) || body.results.length > 500) throw new Error("grafanaoncall_response_invalid");
  return body.results.filter(isRecord).flatMap((g) => {
    const id = boundedText(g.id, 64);
    if (!id || !/^[A-Za-z0-9_-]+$/.test(id) || (g.state !== "firing" && g.state !== "new" && g.state !== "acknowledged")) return [];
    return [{ id, title: boundedText(g.title, 512), state: g.state, createdAt: isoTime(g.created_at) }];
  });
}

export class GrafanaOnCallReadClient {
  constructor(private readonly baseUrl: string, private readonly token: string) {
    if (!/^[A-Za-z0-9_.-]{16,300}$/.test(token)) throw new Error("grafanaoncall_token_invalid");
  }
  async listOpenAlertGroups(): Promise<GrafanaAlertGroup[]> {
    return parseAlertGroups(await getJson(`${this.baseUrl}/api/v1/alert_groups/`, { authorization: this.token }, "grafanaoncall"));
  }
}
