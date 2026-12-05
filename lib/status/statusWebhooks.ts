/**
 * Status page events for customer webhooks (pure): which workspaces get them, and the payloads.
 * The same facts as the status email, so a team can route V19's own incidents and maintenance
 * into their pager or chat through the webhook endpoints they already have.
 */
import { endpointSubscribesTo, type WebhookEventKind } from "@/lib/webhooks/webhookEventKinds";

export type StatusWebhookKind = Extract<WebhookEventKind, "status.incident_updated" | "status.maintenance_updated">;

/** Most workspaces one status event is queued for in one run. */
export const STATUS_WEBHOOK_ORG_MAX = 1_000;

export interface EndpointRow { organizationId: string; subscribedEvents: unknown; revokedAt: Date | null }

/** Workspaces with at least one live endpoint subscribed to `kind` (or "*"), each once, in first-seen order. */
export function workspacesToNotify(endpoints: readonly EndpointRow[], kind: StatusWebhookKind, max = STATUS_WEBHOOK_ORG_MAX): string[] {
  const out = new Set<string>();
  for (const e of endpoints) {
    if (out.size >= max) break;
    if (e.revokedAt) continue;
    const subs = Array.isArray(e.subscribedEvents) ? e.subscribedEvents.filter((s): s is string => typeof s === "string") : [];
    if (endpointSubscribesTo(subs, kind)) out.add(e.organizationId);
  }
  return [...out];
}

export interface IncidentEventInput {
  notice: "opened" | "updated" | "resolved";
  incident: { id: string; title: string; impact: string; status: string; components: readonly string[]; startedAt: string };
  update: { status: string; body: string; at: string };
  siteUrl: string;
}

export function incidentEventData(i: IncidentEventInput): Record<string, unknown> {
  return {
    incidentId: i.incident.id,
    notice: i.notice,
    title: i.incident.title,
    impact: i.incident.impact,
    status: i.incident.status,
    components: [...i.incident.components],
    startedAt: i.incident.startedAt,
    update: { status: i.update.status, body: i.update.body.trim().slice(0, 4_000), at: i.update.at },
    url: `${i.siteUrl}/status/incidents/${encodeURIComponent(i.incident.id)}`,
  };
}

export interface MaintenanceEventInput {
  notice: "scheduled" | "reminder" | "started" | "completed" | "cancelled";
  maintenance: { id: string; title: string; body: string; components: readonly string[]; scheduledFor: string; scheduledUntil: string };
  siteUrl: string;
}

export function maintenanceEventData(m: MaintenanceEventInput): Record<string, unknown> {
  return {
    maintenanceId: m.maintenance.id,
    notice: m.notice,
    title: m.maintenance.title,
    body: m.maintenance.body.trim().slice(0, 4_000),
    components: [...m.maintenance.components],
    scheduledFor: m.maintenance.scheduledFor,
    scheduledUntil: m.maintenance.scheduledUntil,
    url: `${m.siteUrl}/status/maintenance/${encodeURIComponent(m.maintenance.id)}`,
  };
}
