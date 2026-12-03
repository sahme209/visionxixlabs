import { prisma } from "@/lib/db";
import { buildChangeTicketListResponse, type ChangeTicketListRepo, type ChangeTicketListRow } from "@/lib/releaseops/changeTicketListResponder";
import { buildIncidentListResponse, type DeploymentIncidentListRepo, type IncidentView } from "@/lib/releaseops/deploymentIncidentResponder";
import { ticketDirectoryLimit } from "@/lib/tauri/ticketDirectoryContract";

/** One row in the cockpit Tickets list: the same records the desktop Tickets view shows. */
export type TicketInboxRow =
  | { kind: "change"; id: string; reference: string; title: string; provider: ChangeTicketListRow["provider"]; status: string; priority: string; webUrl: string | null; at: string; linkedReleaseCount: number }
  | { kind: "incident"; id: string; reference: string; title: string; status: string; severity: string; webUrl: string | null; at: string; releaseId: string };

export type TicketInbox = { rows: TicketInboxRow[]; changes: "available" | "unavailable"; incidents: "available" | "unavailable" };

export const TICKET_FILTERS = ["open", "changes", "incidents", "resolved", "all"] as const;
export type TicketFilter = (typeof TICKET_FILTERS)[number];
export const TICKET_FILTER_LABELS: Record<TicketFilter, string> = { open: "Open", changes: "Changes", incidents: "Incidents", resolved: "Resolved", all: "All tickets" };

/** Same open/resolved rules as the desktop Tickets view. */
export function inTicketFilter(row: TicketInboxRow, filter: TicketFilter): boolean {
  if (filter === "all") return true;
  if (filter === "changes") return row.kind === "change";
  if (filter === "incidents") return row.kind === "incident";
  if (filter === "resolved") return row.kind === "incident" ? row.status === "resolved" : row.status === "implemented";
  return row.kind === "incident" ? row.status === "open" || row.status === "mitigated" : ["pending", "in_progress", "approved"].includes(row.status);
}

export function parseTicketFilter(value: unknown): TicketFilter {
  return typeof value === "string" && (TICKET_FILTERS as readonly string[]).includes(value) ? value as TicketFilter : "open";
}

/** Only Jira and ServiceNow change tickets can start a release draft (same as the desktop app). */
export function canStartReleaseFrom(row: TicketInboxRow): boolean {
  return row.kind === "change" && (row.provider === "jira" || row.provider === "servicenow");
}

function changeRow(t: ChangeTicketListRow): TicketInboxRow {
  return { kind: "change", id: t.id, reference: t.externalKey, title: t.title, provider: t.provider, status: t.status, priority: t.priority, webUrl: t.webUrl, at: t.lastSyncedAtIso, linkedReleaseCount: t.linkedReleaseCount };
}

function incidentRow(i: IncidentView): TicketInboxRow {
  return { kind: "incident", id: i.id, reference: i.id, title: i.title, status: i.status, severity: i.severity, webUrl: i.externalUrl, at: i.resolvedAtIso ?? i.mitigatedAtIso ?? i.reportedAtIso, releaseId: i.releaseId };
}

/** Read the workspace's change tickets and deployment incidents, newest first. A failed source reads as unavailable, never as empty. */
export async function readTicketInbox(organizationId: string): Promise<TicketInbox> {
  const [changes, incidents] = await Promise.all([
    buildChangeTicketListResponse(prisma as unknown as ChangeTicketListRepo, organizationId, { take: ticketDirectoryLimit }).catch(() => undefined),
    buildIncidentListResponse({ deploymentIncident: { findMany: args => (prisma as unknown as DeploymentIncidentListRepo).deploymentIncident.findMany({ ...args, take: ticketDirectoryLimit }) } }, { organizationId }).catch(() => undefined),
  ]);
  const changeRows = changes?.body.ok ? changes.body.data.tickets.map(changeRow) : [];
  const incidentRows = incidents?.body.ok ? incidents.body.data.incidents.map(incidentRow) : [];
  return {
    rows: [...changeRows, ...incidentRows].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
    changes: changes?.body.ok ? "available" : "unavailable",
    incidents: incidents?.body.ok ? "available" : "unavailable",
  };
}
