/**
 * Audit log streaming (pure). A workspace pushes its audit log to Splunk (HTTP Event Collector),
 * Datadog Logs, Elasticsearch / Elastic Cloud (bulk API), a syslog collector over TLS (RFC 5424
 * messages carrying CEF, for ArcSight, QRadar, Sentinel's CEF connector and most SIEM collectors),
 * any HTTPS endpoint, or object storage (S3, Azure Blob, Cloud Storage; see auditObjectSink.ts),
 * in order, without polling. Each stream keeps a cursor at the last
 * event the destination accepted, so a failed send is retried from the same place and nothing is
 * skipped or delivered twice by V19. Events are sent once they are a minute old, so an event committed
 * a little late with an earlier timestamp is not passed over.
 */
import type { AuditExportRow } from "./auditExport";

export const AUDIT_STREAM_KINDS = ["splunk_hec", "datadog", "elastic", "syslog", "http", "s3", "azure_blob", "gcs"] as const;
export type AuditStreamKind = (typeof AUDIT_STREAM_KINDS)[number];

/**
 * What each destination is and how far V19 has checked it. "preview" means the format follows the
 * vendor's published API and is covered by V19's own tests, but V19 has not yet delivered to a live
 * account of that product. Never upgrade a kind here without a real end-to-end delivery on record.
 */
export interface AuditStreamKindInfo { label: string; status: "standard" | "preview"; needs: "url" | "site" | "config"; token: "required" | "optional" | "none"; note: string }
export const AUDIT_STREAM_KIND_INFO: Record<AuditStreamKind, AuditStreamKindInfo> = {
  http: { label: "HTTPS endpoint (webhook)", status: "standard", needs: "url", token: "optional", note: "Newline-delimited JSON, one audit event per line, with an optional bearer token. Works with any collector that accepts an HTTPS POST." },
  splunk_hec: { label: "Splunk (HTTP Event Collector)", status: "preview", needs: "url", token: "required", note: "Sends to /services/collector/event with sourcetype v19:audit. Not yet checked against a live Splunk account." },
  datadog: { label: "Datadog Logs", status: "preview", needs: "site", token: "required", note: "Sends to your site's logs intake with source v19. Not yet checked against a live Datadog account." },
  elastic: { label: "Elasticsearch / Elastic Cloud", status: "preview", needs: "url", token: "required", note: "Bulk API with an API key, into the data stream logs-v19.audit-default unless you name an index. Not yet checked against a live Elastic account." },
  syslog: { label: "Syslog over TLS (CEF)", status: "preview", needs: "url", token: "none", note: "RFC 5424 messages over TLS (tls://host:6514) carrying CEF, for ArcSight, QRadar, Microsoft Sentinel's CEF connector and similar. Syslog has no delivery receipt, so V19 counts a batch delivered once every byte has been written to the TLS connection without an error. Not yet checked against a live SIEM." },
  s3: { label: "Amazon S3", status: "preview", needs: "config", token: "none", note: "One NDJSON object per batch, written with a short-lived V19 identity your AWS role trusts. No access key is stored." },
  azure_blob: { label: "Azure Blob Storage", status: "preview", needs: "config", token: "none", note: "One NDJSON blob per batch, written with a federated V19 identity. No key is stored." },
  gcs: { label: "Google Cloud Storage", status: "preview", needs: "config", token: "none", note: "One NDJSON object per batch, written through workload identity federation. No key is stored." },
};

/** Default Elastic target: a data stream that Elastic's built-in logs-*-* template creates on first write. */
export const ELASTIC_DEFAULT_INDEX = "logs-v19.audit-default";
const ELASTIC_INDEX = /^(?![-_+.])[a-z0-9][a-z0-9._-]{0,254}$/;
export const SYSLOG_DEFAULT_PORT = 6514;

/** Datadog sites (https://docs.datadoghq.com/getting_started/site/). The intake host is derived, never typed. */
export const DATADOG_SITES = ["datadoghq.com", "us3.datadoghq.com", "us5.datadoghq.com", "datadoghq.eu", "ap1.datadoghq.com", "ap2.datadoghq.com", "ddog-gov.com"] as const;
export type DatadogSite = (typeof DATADOG_SITES)[number];

export const MAX_AUDIT_STREAMS = 5;
export const AUDIT_STREAM_BATCH = 500;
export const AUDIT_STREAM_SETTLE_MS = 60_000;
export const AUDIT_STREAM_MAX_BACKFILL_DAYS = 30;

export function datadogIntakeUrl(site: DatadogSite): string {
  return `https://http-intake.logs.${site}/api/v2/logs`;
}

/** The URL a stream sends to: Datadog's intake for its site, Splunk's event endpoint, or the given URL. */
export function resolveStreamUrl(kind: AuditStreamKind, url: string | null, site: DatadogSite | null): string | null {
  if (kind === "datadog") return site ? datadogIntakeUrl(site) : null;
  if (!url) return null;
  if (kind === "syslog") return resolveSyslogUrl(url);
  if (kind === "elastic") {
    let u: URL;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== "https:" || u.search || u.hash || u.username || u.password) return null;
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.at(-1) === "_bulk") parts.pop();
    if (parts.length > 1) return null;
    const index = parts[0] ? decodeURIComponent(parts[0]) : ELASTIC_DEFAULT_INDEX;
    if (!ELASTIC_INDEX.test(index)) return null;
    u.pathname = `/${index}/_bulk`;
    return u.toString();
  }
  if (kind === "splunk_hec") {
    let u: URL;
    try { u = new URL(url); } catch { return null; }
    const path = u.pathname.replace(/\/+$/, "");
    if (path === "" ) u.pathname = "/services/collector/event";
    else if (path === "/services/collector") u.pathname = "/services/collector/event";
    else if (path !== "/services/collector/event") return null;
    return u.toString();
  }
  return url;
}

/** A syslog collector address: tls://host[:port]. Plain-text syslog (udp/tcp) is refused: audit data stays encrypted. */
export function resolveSyslogUrl(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "tls:" || !u.hostname || u.username || u.password || u.search || u.hash || (u.pathname && u.pathname !== "/")) return null;
  const port = u.port ? Number(u.port) : SYSLOG_DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return `tls://${u.hostname}:${port}`;
}

/** The host and port of a resolved syslog URL. */
export function syslogTarget(url: string): { host: string; port: number } | null {
  const resolved = resolveSyslogUrl(url);
  if (!resolved) return null;
  const u = new URL(resolved);
  return { host: u.hostname.replace(/^\[|\]$/g, ""), port: Number(u.port) };
}

/** The https:// form of a syslog address, so the shared private-network check can vet its host. */
export function syslogCheckUrl(url: string): string | null {
  const t = syslogTarget(url);
  return t ? `https://${t.host.includes(":") ? `[${t.host}]` : t.host}:${t.port}/` : null;
}

const plain = (r: AuditExportRow) => ({ id: r.id, occurredAt: r.occurredAt.toISOString(), action: r.action, outcome: r.outcome, actorKind: r.actorKind, actorUserId: r.actorUserId, entityRef: r.entityRef, correlationId: r.correlationId, source: r.source, errorCode: r.errorCode });

export interface StreamRequest { url: string; headers: Record<string, string>; body: string }

/** Build one delivery request. The token goes only in the destination's own header. */
export function buildStreamRequest(input: { kind: AuditStreamKind; url: string; token: string | null; workspaceId: string; rows: readonly AuditExportRow[] }): StreamRequest {
  const { kind, url, token, workspaceId, rows } = input;
  if (kind === "splunk_hec") {
    const body = rows.map((r) => JSON.stringify({ time: r.occurredAt.getTime() / 1000, host: "v19", source: "v19", sourcetype: "v19:audit", fields: { workspace: workspaceId }, event: plain(r) })).join("\n");
    return { url, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Splunk ${token}` } : {}) }, body };
  }
  if (kind === "datadog") {
    const body = JSON.stringify(rows.map((r) => ({ ddsource: "v19", service: "v19-audit", hostname: "v19", ddtags: `workspace:${workspaceId},outcome:${r.outcome}`, message: `${r.action} ${r.outcome}`, timestamp: r.occurredAt.getTime(), v19: plain(r) })));
    return { url, headers: { "Content-Type": "application/json", ...(token ? { "DD-API-KEY": token } : {}) }, body };
  }
  if (kind === "elastic") {
    // `create` with the event id as _id: a retried batch can't write an event twice (the copy is refused
    // with 409, which counts as delivered), and data streams accept only `create`.
    const body = rows.map((r) => `${JSON.stringify({ create: { _id: r.id } })}\n${JSON.stringify(elasticDocument(workspaceId, r))}\n`).join("");
    return { url, headers: { "Content-Type": "application/x-ndjson", ...(token ? { Authorization: `ApiKey ${token}` } : {}) }, body };
  }
  if (kind === "syslog") throw new Error("syslog streams are sent over TLS with buildSyslogBatch, not HTTP");
  const body = rows.map((r) => JSON.stringify({ workspace: workspaceId, ...plain(r) })).join("\n") + (rows.length ? "\n" : "");
  return { url, headers: { "Content-Type": "application/x-ndjson", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body };
}

/** An audit event as an Elastic Common Schema document. */
export function elasticDocument(workspaceId: string, r: AuditExportRow): Record<string, unknown> {
  const outcome = r.outcome === "success" ? "success" : r.outcome === "failure" || r.outcome === "blocked" ? "failure" : "unknown";
  return {
    "@timestamp": r.occurredAt.toISOString(),
    message: `${r.action} ${r.outcome}`,
    event: { id: r.id, action: r.action, outcome, kind: "event", category: ["configuration"], dataset: "v19.audit", provider: "v19" },
    ...(r.actorUserId ? { user: { id: r.actorUserId } } : {}),
    ...(r.correlationId ? { trace: { id: r.correlationId } } : {}),
    v19: { workspace: workspaceId, ...plain(r) },
  };
}

/**
 * Whether an Elastic bulk response accepted every event. `errors: false`, or only 409 conflicts on
 * `create` (the event is already there from an earlier attempt), counts as accepted.
 */
export function elasticBulkAccepted(responseText: string): { ok: true } | { ok: false; error: string } {
  let parsed: unknown;
  try { parsed = JSON.parse(responseText); } catch { return { ok: false, error: "elastic_response_unreadable" }; }
  if (!parsed || typeof parsed !== "object") return { ok: false, error: "elastic_response_unreadable" };
  const body = parsed as { errors?: unknown; items?: unknown };
  if (body.errors === false) return { ok: true };
  if (body.errors !== true || !Array.isArray(body.items)) return { ok: false, error: "elastic_response_unreadable" };
  for (const item of body.items) {
    const op = item && typeof item === "object" ? (Object.values(item as Record<string, unknown>)[0] as { status?: unknown; error?: { type?: unknown } } | undefined) : undefined;
    const status = typeof op?.status === "number" ? op.status : 0;
    if (status === 409 || (status >= 200 && status < 300)) continue;
    const type = typeof op?.error?.type === "string" ? op.error.type.replace(/[^a-z_]/g, "").slice(0, 60) : "";
    return { ok: false, error: `elastic_item_${status || "error"}${type ? `_${type}` : ""}` };
  }
  return { ok: true };
}

const cefHeader = (v: string) => v.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
const cefValue = (v: string) => v.replace(/\\/g, "\\\\").replace(/=/g, "\\=").replace(/\r?\n|\r/g, "\\n");

/** CEF severity (0–10) from the audit outcome. */
export function cefSeverity(outcome: string): number {
  return outcome === "blocked" ? 7 : outcome === "failure" ? 5 : 3;
}

/** One audit event as a CEF:0 record (ArcSight Common Event Format). */
export function cefRecord(workspaceId: string, r: AuditExportRow): string {
  const ext: Array<[string, string | null]> = [["rt", String(r.occurredAt.getTime())], ["act", r.action], ["outcome", r.outcome], ["externalId", r.id], ["suid", r.actorUserId]];
  // Custom string fields carry their label only when they carry a value.
  const custom: Array<[string, string | null]> = [["workspace", workspaceId], ["entity", r.entityRef], ["correlationId", r.correlationId], ["actorKind", r.actorKind], ["source", r.source], ["errorCode", r.errorCode]];
  custom.forEach(([label, value], i) => { if (value) ext.push([`cs${i + 1}Label`, label], [`cs${i + 1}`, value]); });
  const extension = ext.filter(([, v]) => v !== null && v !== "").map(([k, v]) => `${k}=${cefValue(v as string)}`).join(" ");
  return `CEF:0|Vision XIX Labs|V19|1|${cefHeader(r.action)}|${cefHeader(`${r.action} ${r.outcome}`)}|${cefSeverity(r.outcome)}|${extension}`;
}

/**
 * The batch as RFC 5424 syslog messages with octet-counting framing (RFC 5425 / 6587), ready to write to
 * a TLS connection. Facility 13 (log audit); severity follows the outcome.
 */
export function buildSyslogBatch(workspaceId: string, rows: readonly AuditExportRow[]): string {
  return rows.map((r) => {
    const severity = r.outcome === "blocked" ? 4 : r.outcome === "failure" ? 3 : 5;
    const msgId = r.action.replace(/[^\x21-\x7e]/g, "_").slice(0, 32) || "-";
    const msg = `<${13 * 8 + severity}>1 ${r.occurredAt.toISOString()} v19 v19-audit - ${msgId} - ${cefRecord(workspaceId, r)}`;
    return `${new TextEncoder().encode(msg).length} ${msg}`;
  }).join("");
}

/** Minutes to wait after `failures` consecutive failed sends: 1, 2, 4 … capped at an hour. */
export function streamBackoffMs(failures: number): number {
  if (failures <= 0) return 0;
  return Math.min(60, 2 ** Math.min(failures - 1, 6)) * 60_000;
}

export function streamDue(s: { consecutiveFailures: number; lastAttemptAt: Date | null }, now: Date): boolean {
  if (!s.lastAttemptAt || s.consecutiveFailures === 0) return true;
  return now.getTime() - s.lastAttemptAt.getTime() >= streamBackoffMs(s.consecutiveFailures);
}

/** A short, secret-free reason for a failed send. */
export function classifyStreamFailure(r: { status: number | null; timedOut: boolean; networkError: boolean }): string {
  if (r.timedOut) return "timeout";
  if (r.status !== null) return r.status >= 300 && r.status < 400 ? "redirect_refused" : `http_${r.status}`;
  return "network_error";
}
