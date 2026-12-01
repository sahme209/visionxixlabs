/**
 * Audit log streaming (pure). A workspace pushes its audit log to Splunk (HTTP Event Collector),
 * Datadog Logs, any HTTPS endpoint, or object storage (S3, Azure Blob, Cloud Storage; see
 * auditObjectSink.ts), in order, without polling. Each stream keeps a cursor at the last
 * event the destination accepted, so a failed send is retried from the same place and nothing is
 * skipped or delivered twice by V19. Events are sent once they are a minute old, so an event committed
 * a little late with an earlier timestamp is not passed over.
 */
import type { AuditExportRow } from "./auditExport";

export const AUDIT_STREAM_KINDS = ["splunk_hec", "datadog", "http", "s3", "azure_blob", "gcs"] as const;
export type AuditStreamKind = (typeof AUDIT_STREAM_KINDS)[number];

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
  const body = rows.map((r) => JSON.stringify({ workspace: workspaceId, ...plain(r) })).join("\n") + (rows.length ? "\n" : "");
  return { url, headers: { "Content-Type": "application/x-ndjson", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body };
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
