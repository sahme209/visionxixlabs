/**
 * Incident Webhook Receiver.
 *
 * Inbound lane for incident providers (PagerDuty / Opsgenie / Slack /
 * Microsoft Teams). Same shape as the telemetry receiver:
 *
 *   - HMAC-SHA256 verification using a secret assigned to one workspace
 *     and provider. Incoming workspace assertions must match that assignment.
 *   - Per-provider normaliser maps vendor payload → canonical
 *     IncidentRecord.
 *   - Payloads pass through redactPayload before persistence.
 *   - Normalized observations are written durably after source verification.
 *
 * The receiver stores normalized evidence for read-only report consumers.
 */

import "server-only";

import { createHmac, timingSafeEqual } from "crypto";
import { loadAppEnv } from "@/lib/config/env";
import { redactPayload } from "@/lib/api/redaction";
import {MAX_INBOUND_BODY_BYTES, MAX_INBOUND_OBSERVATIONS, storeInboundObservations} from "@/lib/observations/inboundObservationStore";
import type {
  IncidentProvider,
  IncidentRecord,
  IncidentSeverity,
  IncidentStatus,
} from "./incidentResponseModel";

// ---------------------------------------------------------------------------
// Receiver entry
// ---------------------------------------------------------------------------

export type IncidentReceiverProvider = "pagerduty" | "opsgenie" | "slack" | "teams";

export interface ReceiveIncidentInput {
  provider: IncidentReceiverProvider;
  rawBody: string;
  signatureHeader: string | null;
  tenantHeader: string | null;
}

export interface ReceiveIncidentResult {
  ok: boolean;
  status: number;
  enqueued: number;
  reason?: string;
  records: IncidentRecord[];
}

export async function receiveIncidentWebhook(input: ReceiveIncidentInput): Promise<ReceiveIncidentResult> {
  const {incidentWebhookSecret: secret, incidentWebhookTenantId: tenantId, incidentWebhookProvider: provider} = loadAppEnv();

  if (!secret) {
    return { ok: false, status: 401, enqueued: 0, reason: "secret_not_configured", records: [] };
  }
  if (!tenantId || !provider) {
    return { ok: false, status: 401, enqueued: 0, reason: "receiver_not_configured", records: [] };
  }
  if (input.provider !== provider || (input.tenantHeader !== null && input.tenantHeader !== tenantId)) {
    return { ok: false, status: 401, enqueued: 0, reason: "invalid_source", records: [] };
  }
  return receiveSignedIncident({ tenantId, provider: input.provider, secret, rawBody: input.rawBody, signatureHeader: input.signatureHeader });
}

/**
 * Verify, parse and store one incident delivery for a known workspace and signing secret. Used by
 * the server-wide receiver above and by each workspace's own incident webhook endpoint.
 */
export async function receiveSignedIncident(input: { tenantId: string; provider: IncidentReceiverProvider; secret: string; rawBody: string; signatureHeader: string | null }): Promise<ReceiveIncidentResult> {
  const { tenantId, secret, provider } = input;
  if (!input.signatureHeader) {
    return { ok: false, status: 401, enqueued: 0, reason: "missing_signature", records: [] };
  }
  if (!verifyHmac(secret, input.rawBody, input.signatureHeader)) {
    return { ok: false, status: 401, enqueued: 0, reason: "invalid_signature", records: [] };
  }

  if (Buffer.byteLength(input.rawBody) > MAX_INBOUND_BODY_BYTES) {
    return {ok: false, status: 413, enqueued: 0, reason: "body_size_invalid", records: []};
  }
  let parsed: unknown;
  try { parsed = JSON.parse(input.rawBody); }
  catch { return { ok: false, status: 400, enqueued: 0, reason: "invalid_json", records: [] }; }

  const redacted = redactPayload(parsed);
  const records = normalise(input.provider, redacted);

  if (records.length === 0) {
    return { ok: true, status: 202, enqueued: 0, reason: "no_records_in_payload", records: [] };
  }

  if (records.length > MAX_INBOUND_OBSERVATIONS) {
    return {ok: false, status: 413, enqueued: 0, reason: "batch_size_invalid", records: []};
  }
  try {
    const enqueued = await storeInboundObservations(tenantId, "incident", provider, input.rawBody, records);
    return {ok: true, status: 200, enqueued, records: enqueued ? records : []};
  } catch {
    return {ok: false, status: 503, enqueued: 0, reason: "storage_unavailable", records: []};
  }
}

// ---------------------------------------------------------------------------
// HMAC
// ---------------------------------------------------------------------------

/**
 * Accepts a plain hex HMAC-SHA256, "sha256=<hex>", or PagerDuty v3's "v1=<hex>" list (PagerDuty
 * sends several comma-separated signatures while a secret rotates; any one matching is enough).
 */
export function verifyHmac(secret: string, body: string, header: string): boolean {
  const computed = Buffer.from(createHmac("sha256", secret).update(body).digest("hex"), "hex");
  return header.split(",").slice(0, 8).some((part) => {
    const provided = part.trim().replace(/^(sha256|v1)=/i, "");
    if (!/^[0-9a-f]{64}$/i.test(provided)) return false;
    try { return timingSafeEqual(Buffer.from(provided, "hex"), computed); } catch { return false; }
  });
}

// ---------------------------------------------------------------------------
// Per-provider normalisers
// ---------------------------------------------------------------------------

function normalise(provider: IncidentReceiverProvider, body: unknown): IncidentRecord[] {
  switch (provider) {
    case "pagerduty": return normalisePagerDuty(body);
    case "opsgenie":  return normaliseOpsgenie(body);
    case "slack":     return normaliseSlack(body);
    case "teams":     return normaliseTeams(body);
  }
}

interface PdMessage {
  event?: string;
  incident?: {
    id?: string;
    incident_number?: number;
    title?: string;
    description?: string;
    urgency?: string;
    status?: string;
    created_at?: string;
    resolved_at?: string;
    service?: { summary?: string };
    html_url?: string;
    assignments?: { assignee?: { summary?: string } }[];
  };
  messages?: PdMessage[];
}

/** PagerDuty V3 webhooks: { event: { event_type: "incident.triggered", resource_type, data: {...} } }. */
interface PdV3Event {
  event?: {
    event_type?: string;
    resource_type?: string;
    data?: {
      id?: string; number?: number; title?: string; urgency?: string; status?: string; created_at?: string;
      service?: { summary?: string }; html_url?: string; priority?: { summary?: string } | null;
      assignees?: { summary?: string }[];
    };
  };
}

function normalisePagerDuty(body: unknown): IncidentRecord[] {
  if (!body || typeof body !== "object") return [];
  const v3 = (body as PdV3Event).event;
  if (v3 && typeof v3 === "object" && v3.data && (v3.resource_type === undefined || v3.resource_type === "incident") && (v3.event_type ?? "").startsWith("incident.")) {
    const d = v3.data;
    // A PagerDuty priority named P1 (or SEV1) is the strongest signal; otherwise use urgency.
    const priority = (d.priority?.summary ?? "").toUpperCase();
    const severity: IncidentSeverity = /^(P1|SEV-?1)$/.test(priority) ? "p1" : /^(P2|SEV-?2)$/.test(priority) ? "p2" : mapPdUrgency(d.urgency);
    return [mapPagerDuty({
      event: v3.event_type,
      incident: { id: d.id, incident_number: d.number, title: d.title, urgency: severity === "p1" ? "high" : d.urgency, status: d.status, created_at: d.created_at, service: d.service, html_url: d.html_url, assignments: d.assignees?.map((a) => ({ assignee: a })) },
    })];
  }
  const msg = body as PdMessage;
  const messages = msg.messages ?? (msg.incident ? [msg] : []);
  return messages
    .filter((m) => !!m.incident)
    .map((m) => mapPagerDuty(m));
}

function mapPagerDuty(m: PdMessage): IncidentRecord {
  const inc = m.incident!;
  const status = mapPdStatus(inc.status, m.event);
  const sev = mapPdUrgency(inc.urgency);
  const responder = inc.assignments?.[0]?.assignee?.summary;
  return {
    id: `incident:pagerduty:${inc.id ?? inc.incident_number ?? Date.now()}`,
    provider: "pagerduty",
    externalId: String(inc.id ?? inc.incident_number ?? "unknown"),
    title: inc.title ?? `PagerDuty incident #${inc.incident_number ?? "?"}`,
    severity: sev,
    status,
    affectedService: inc.service?.summary,
    triggeredAt: inc.created_at ?? new Date().toISOString(),
    resolvedAt: inc.resolved_at,
    responder: responder ? { id: `responder:${responder}`, name: responder, sourceMode: "live" } : undefined,
    externalUrl: inc.html_url,
    sourceMode: "live",
    summary: inc.description ?? inc.title ?? "PagerDuty incident",
    linkedTelemetrySignalIds: [],
    linkedRiskIds: [],
    safeNextAction: { label: "Open Risk Queue", href: "/dashboard/risks" },
  };
}

function mapPdStatus(status: string | undefined, event: string | undefined): IncidentStatus {
  const e = (event ?? "").toLowerCase();
  if (e.includes("acknowledge")) return "acknowledged";
  if (e.includes("resolve")) return "resolved";
  switch ((status ?? "").toLowerCase()) {
    case "triggered":    return "triggered";
    case "acknowledged": return "acknowledged";
    case "resolved":     return "resolved";
    default:             return "triggered";
  }
}

function mapPdUrgency(urgency: string | undefined): IncidentSeverity {
  switch ((urgency ?? "").toLowerCase()) {
    case "high": return "p1";
    case "low":  return "p3";
    default:     return "p2";
  }
}

interface OpsgenieAlert {
  alertId?: string;
  alias?: string;
  message?: string;
  description?: string;
  priority?: string;
  source?: string;
  responders?: { name?: string; type?: string }[];
  tags?: string[];
  details?: Record<string, string>;
  webhookUrl?: string;
}

interface OpsgenieWebhook {
  action?: string;
  alert?: OpsgenieAlert;
}

function normaliseOpsgenie(body: unknown): IncidentRecord[] {
  if (!body || typeof body !== "object") return [];
  const wb = body as OpsgenieWebhook;
  if (!wb.alert) return [];
  const a = wb.alert;
  const sev = mapOpsgeniePriority(a.priority);
  const status = mapOpsgenieAction(wb.action);
  const responder = a.responders?.[0]?.name;
  return [{
    id: `incident:opsgenie:${a.alertId ?? a.alias ?? Date.now()}`,
    provider: "opsgenie",
    externalId: String(a.alertId ?? a.alias ?? "unknown"),
    title: a.message ?? "Opsgenie alert",
    severity: sev,
    status,
    affectedService: a.source,
    triggeredAt: new Date().toISOString(),
    responder: responder ? { id: `responder:${responder}`, name: responder, sourceMode: "live" } : undefined,
    externalUrl: a.webhookUrl,
    sourceMode: "live",
    summary: a.description ?? a.message ?? "Opsgenie alert",
    linkedTelemetrySignalIds: [],
    linkedRiskIds: [],
    safeNextAction: { label: "Open Risk Queue", href: "/dashboard/risks" },
  }];
}

function mapOpsgeniePriority(p: string | undefined): IncidentSeverity {
  switch ((p ?? "").toUpperCase()) {
    case "P1": return "p1";
    case "P2": return "p2";
    case "P3": return "p3";
    case "P4": return "p4";
    case "P5": return "p5";
    default:   return "p3";
  }
}

function mapOpsgenieAction(a: string | undefined): IncidentStatus {
  const v = (a ?? "").toLowerCase();
  if (v === "create" || v === "open") return "triggered";
  if (v === "acknowledge") return "acknowledged";
  if (v === "close" || v === "resolve") return "resolved";
  return "triggered";
}

interface SlackPayload {
  type?: string;
  event?: { text?: string; channel?: string; ts?: string; user?: string };
}

function normaliseSlack(body: unknown): IncidentRecord[] {
  if (!body || typeof body !== "object") return [];
  const sp = body as SlackPayload;
  if (!sp.event?.text) return [];
  return [{
    id: `incident:slack:${sp.event.ts ?? Date.now()}`,
    provider: "slack_alerts",
    externalId: sp.event.ts ?? "unknown",
    title: sp.event.text.slice(0, 120),
    severity: detectSeverityFromText(sp.event.text),
    status: "triggered",
    affectedService: sp.event.channel,
    triggeredAt: sp.event.ts ? new Date(Number(sp.event.ts) * 1000).toISOString() : new Date().toISOString(),
    sourceMode: "live",
    summary: sp.event.text,
    linkedTelemetrySignalIds: [],
    linkedRiskIds: [],
    safeNextAction: { label: "Open Risk Queue", href: "/dashboard/risks" },
  }];
}

interface TeamsPayload {
  title?: string;
  text?: string;
  themeColor?: string;
  sections?: { activityTitle?: string; activitySubtitle?: string }[];
}

function normaliseTeams(body: unknown): IncidentRecord[] {
  if (!body || typeof body !== "object") return [];
  const tp = body as TeamsPayload;
  if (!tp.title && !tp.text) return [];
  return [{
    id: `incident:teams:${Date.now()}`,
    provider: "microsoft_teams",
    externalId: `teams:${Date.now()}`,
    title: tp.title ?? tp.text!.slice(0, 120),
    severity: detectSeverityFromText(`${tp.title ?? ""} ${tp.text ?? ""}`),
    status: "triggered",
    triggeredAt: new Date().toISOString(),
    sourceMode: "live",
    summary: tp.text ?? tp.title ?? "Teams alert",
    linkedTelemetrySignalIds: [],
    linkedRiskIds: [],
    safeNextAction: { label: "Open Risk Queue", href: "/dashboard/risks" },
  }];
}

function detectSeverityFromText(text: string): IncidentSeverity {
  const t = text.toLowerCase();
  if (/\b(p1|sev1|critical|outage|down)\b/.test(t)) return "p1";
  if (/\b(p2|sev2|high|major|degraded)\b/.test(t)) return "p2";
  if (/\b(p3|sev3|medium|warning)\b/.test(t)) return "p3";
  if (/\b(p4|sev4|low|minor)\b/.test(t)) return "p4";
  return "p3";
}

// Map IncidentReceiverProvider → canonical IncidentProvider for the model
export function toIncidentProvider(receiver: IncidentReceiverProvider): IncidentProvider {
  switch (receiver) {
    case "pagerduty": return "pagerduty";
    case "opsgenie":  return "opsgenie";
    case "slack":     return "slack_alerts";
    case "teams":     return "microsoft_teams";
  }
}
