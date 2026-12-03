/**
 * The "add an audit stream" form, shared by the cockpit and the desktop app (pure, no server imports).
 * Fields depend on the destination kind; buildStreamBody turns the filled fields into the API body.
 */
export const STREAM_FORM_KINDS = ["http", "splunk_hec", "datadog", "elastic", "syslog", "s3", "azure_blob", "gcs"] as const;
export type StreamFormKind = (typeof STREAM_FORM_KINDS)[number];

export interface StreamFormField { key: string; label: string; placeholder?: string; secret?: boolean; optional?: boolean; hint?: string }

const PREFIX: StreamFormField = { key: "prefix", label: "Folder prefix", optional: true, placeholder: "security/v19/" };

export const STREAM_FORM_FIELDS: Record<StreamFormKind, StreamFormField[]> = {
  http: [{ key: "url", label: "HTTPS URL", placeholder: "https://collector.example.com/v19" }, { key: "token", label: "Bearer token", secret: true, optional: true }],
  splunk_hec: [{ key: "url", label: "HEC URL", placeholder: "https://splunk.example.com:8088" }, { key: "token", label: "HEC token", secret: true }],
  datadog: [{ key: "site", label: "Datadog site" }, { key: "token", label: "Datadog API key", secret: true }],
  elastic: [{ key: "url", label: "Elasticsearch URL", placeholder: "https://my-deployment.es.us-east-1.aws.elastic.cloud", hint: "Optionally end with /index-name. Default: the data stream logs-v19.audit-default." }, { key: "token", label: "API key (encoded)", secret: true }],
  syslog: [{ key: "url", label: "Syslog collector", placeholder: "tls://siem.example.com:6514", hint: "TLS only. The collector's certificate must be valid for this hostname." }],
  s3: [{ key: "bucket", label: "Bucket" }, { key: "region", label: "Region", placeholder: "us-east-1" }, { key: "roleArn", label: "IAM role ARN", placeholder: "arn:aws:iam::123456789012:role/v19-audit" }, PREFIX],
  azure_blob: [{ key: "account", label: "Storage account" }, { key: "container", label: "Container" }, { key: "tenantId", label: "Tenant ID" }, { key: "clientId", label: "App (client) ID" }, PREFIX],
  gcs: [{ key: "bucket", label: "Bucket" }, { key: "workloadIdentityProvider", label: "Workload identity provider", placeholder: "//iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/pool/providers/v19" }, { key: "serviceAccount", label: "Service account", optional: true }, PREFIX],
};

const OBJECT = new Set<StreamFormKind>(["s3", "azure_blob", "gcs"]);

/** The PUT body for a new stream, or a message naming the first missing field. */
export function buildStreamBody(kind: StreamFormKind, name: string, values: Record<string, string>, backfillDays: number): { ok: true; body: Record<string, unknown> } | { ok: false; error: string } {
  const trimmedName = name.trim();
  if (!trimmedName) return { ok: false, error: "Give the stream a name." };
  const missing = STREAM_FORM_FIELDS[kind].find((f) => !f.optional && !(values[f.key] ?? "").trim());
  if (missing) return { ok: false, error: `${missing.label} is required.` };
  const body: Record<string, unknown> = { name: trimmedName, kind, backfillDays };
  if (OBJECT.has(kind)) {
    const config: Record<string, string> = {};
    for (const f of STREAM_FORM_FIELDS[kind]) { const v = (values[f.key] ?? "").trim(); if (v) config[f.key] = v; }
    body.config = config;
  } else {
    for (const f of STREAM_FORM_FIELDS[kind]) {
      const v = f.secret ? values[f.key] ?? "" : (values[f.key] ?? "").trim();
      if (v) body[f.key] = v;
    }
  }
  return { ok: true, body };
}

/** Plain-language text for the error codes the streams API returns. */
export function streamErrorText(error: string | undefined, detail?: string): string {
  if (detail && error !== "test_not_accepted") return detail;
  switch (error) {
    case "workspace_admin_required": return "Only workspace owners and admins can manage audit streams.";
    case "destination_refused": return "That address is private or can't be reached from the internet, so V19 won't send audit data to it.";
    case "token_required": return "This destination needs its token or API key.";
    case "audit_stream_limit": return "This workspace already has the maximum number of audit streams.";
    case "test_not_accepted": return `The destination did not accept the test event${detail ? ` (${detail})` : ""}.`;
    case "invalid_payload": return "Some fields are not valid. Check them and try again.";
    default: return "Audit streams are unavailable right now. Try again shortly.";
  }
}

/** The PUT body that turns an existing stream on or off without changing its destination (its token stays). */
export function streamToggleBody(s: { name: string; kind: string; url: string; site: string | null; config?: unknown }, enabled: boolean): Record<string, unknown> {
  if (OBJECT.has(s.kind as StreamFormKind)) return { name: s.name, kind: s.kind, config: s.config ?? {}, enabled };
  if (s.kind === "datadog") return { name: s.name, kind: s.kind, site: s.site, enabled };
  return { name: s.name, kind: s.kind, url: s.url, enabled };
}
