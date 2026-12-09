/**
 * V19 status in the widely used Statuspage v2 JSON shape (summary.json and status.json), so
 * status aggregators, chat integrations and vendor-monitoring tools that already read that
 * format can follow V19 without custom code. Pure: it only reshapes the same report, incidents
 * and maintenance windows /status shows, and never reports better health than /status does.
 *
 * The format has no "unknown" state. A check V19 could not complete is reported as
 * degraded_performance with a description saying it could not be checked, because reporting it
 * as operational would claim more than V19 knows. Informational components (activity, not
 * availability) are left out, as they are left out of the overall verdict.
 */
import type { PublicStatusReport, StatusComponent, StatusVerdict } from "./publicStatusBuilder";

export const STATUSPAGE_SUMMARY_PATH = "/status/api/v2/summary.json";
export const STATUSPAGE_STATUS_PATH = "/status/api/v2/status.json";
export const STATUSPAGE_COMPONENTS_PATH = "/status/api/v2/components.json";
export const STATUSPAGE_INCIDENTS_PATH = "/status/api/v2/incidents.json";
export const STATUSPAGE_UNRESOLVED_PATH = "/status/api/v2/incidents/unresolved.json";
export const STATUSPAGE_MAINTENANCES_PATH = "/status/api/v2/scheduled-maintenances.json";
export const STATUSPAGE_UPCOMING_PATH = "/status/api/v2/scheduled-maintenances/upcoming.json";
export const STATUSPAGE_ACTIVE_PATH = "/status/api/v2/scheduled-maintenances/active.json";

/** Every Statuspage v2 endpoint V19 serves, in the order the format documents them. */
export const STATUSPAGE_PATHS = [
  STATUSPAGE_SUMMARY_PATH,
  STATUSPAGE_STATUS_PATH,
  STATUSPAGE_COMPONENTS_PATH,
  STATUSPAGE_UNRESOLVED_PATH,
  STATUSPAGE_INCIDENTS_PATH,
  STATUSPAGE_UPCOMING_PATH,
  STATUSPAGE_ACTIVE_PATH,
  STATUSPAGE_MAINTENANCES_PATH,
] as const;

/** The format's lists (incidents.json, scheduled-maintenances.json) hold at most this many items. */
export const STATUSPAGE_LIST_LIMIT = 50;

export type StatuspageComponentStatus = "operational" | "degraded_performance" | "partial_outage" | "major_outage" | "under_maintenance";
export type StatuspageIndicator = "none" | "minor" | "major" | "critical" | "maintenance";

export interface StatusIncidentInput {
  id: string;
  title: string;
  impact: string;
  status: string;
  components: unknown;
  startedAt: Date;
  resolvedAt: Date | null;
  updatedAt?: Date;
  updates: ReadonlyArray<{ id: string; status: string; body: string; createdAt: Date }>;
}

export interface StatusMaintenanceInput {
  id: string;
  title: string;
  body: string;
  status: string;
  components: unknown;
  scheduledFor: Date;
  scheduledUntil: Date;
  startedAt?: Date | null;
  completedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

const PAGE_ID = "v19";

const COMPONENT_STATUS: Record<StatusVerdict, StatuspageComponentStatus> = {
  operational: "operational",
  degraded: "degraded_performance",
  down: "major_outage",
  unknown: "degraded_performance",
};

const INCIDENT_IMPACTS = new Set(["minor", "major", "critical"]);
const INCIDENT_STATUSES = new Set(["investigating", "identified", "monitoring", "resolved"]);

function ids(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

const iso = (d: Date) => d.toISOString();

function componentDescription(c: StatusComponent): string {
  return c.verdict === "unknown" ? `Could not be checked: ${c.detail}` : c.detail;
}

/** The Statuspage v2 summary: page, overall status, components, unresolved incidents and maintenance. */
/**
 * Which stores could not be read for this answer. An unread list is never shown as an empty
 * one: the overall status can't be "none" and the list endpoints built from it answer 503.
 */
export type StatuspageUnread = { incidents?: boolean; maintenances?: boolean };

export function statuspageSummary(input: {
  report: PublicStatusReport;
  incidents: ReadonlyArray<StatusIncidentInput>;
  maintenances: ReadonlyArray<StatusMaintenanceInput>;
  siteUrl: string;
  unread?: StatuspageUnread;
}) {
  const { report, siteUrl } = input;
  const updatedAt = report.generatedAt;
  const inMaintenance = new Set(input.maintenances.filter((m) => m.status === "in_progress").flatMap((m) => ids(m.components)));
  const availability = report.components.filter((c) => !c.informational);

  const components = availability.map((c, i): ComponentEntry => {
    let status = COMPONENT_STATUS[c.verdict] ?? "degraded_performance";
    if (inMaintenance.has(c.id) && c.verdict !== "down") status = "under_maintenance";
    return {
      id: c.id,
      name: c.label,
      status,
      description: componentDescription(c),
      position: i + 1,
      created_at: updatedAt,
      updated_at: updatedAt,
      showcase: true,
      group: false,
      group_id: null,
      page_id: PAGE_ID,
      only_show_if_degraded: false,
    };
  });
  const byId = new Map(components.map((c) => [c.id, c]));
  const componentsFor = (value: unknown) => ids(value).flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));

  const incidents = dedupe(input.incidents).filter(isUnresolved).map((i) => incidentEntry(i, componentsFor, siteUrl));
  const scheduledMaintenances = dedupe(input.maintenances)
    .filter((m) => m.status === "scheduled" || m.status === "in_progress")
    .map((m) => maintenanceEntry(m, componentsFor, siteUrl));

  return {
    page: { id: PAGE_ID, name: "V19", url: `${siteUrl}/status`, time_zone: "Etc/UTC", updated_at: updatedAt },
    status: overallStatus(report, incidents, scheduledMaintenances.some((m) => m.status === "in_progress"), input.unread ?? {}),
    components,
    incidents,
    scheduled_maintenances: scheduledMaintenances,
  };
}

export type StatuspageSummary = ReturnType<typeof statuspageSummary>;

function overallStatus(
  report: PublicStatusReport,
  incidents: ReadonlyArray<{ impact: string }>,
  maintenanceInProgress: boolean,
  unread: StatuspageUnread,
): { indicator: StatuspageIndicator; description: string } {
  if (incidents.some((i) => i.impact === "critical")) return { indicator: "critical", description: "Major outage" };
  switch (report.overall) {
    case "down":
      return { indicator: "major", description: "Major outage" };
    case "degraded":
      return { indicator: "minor", description: "Partial degradation" };
    case "unknown":
      return { indicator: "minor", description: "Status unknown: some checks could not be completed" };
  }
  if (incidents.some((i) => i.impact === "major")) return { indicator: "major", description: "Major incident in progress" };
  if (incidents.length > 0) return { indicator: "minor", description: "Incident in progress" };
  // A list that could not be read is not an empty list: never report "all operational" over it.
  if (unread.incidents) return { indicator: "minor", description: "Status unknown: incidents could not be read" };
  if (maintenanceInProgress) return { indicator: "maintenance", description: "Maintenance in progress" };
  if (unread.maintenances) return { indicator: "minor", description: "Status unknown: maintenance could not be read" };
  return { indicator: "none", description: "All systems operational" };
}

/** The short status.json: just the page and the overall status. */
export function statuspageStatus(summary: StatuspageSummary) {
  return { page: summary.page, status: summary.status };
}

interface ComponentEntry {
  id: string;
  name: string;
  status: StatuspageComponentStatus;
  description: string;
  position: number;
  created_at: string;
  updated_at: string;
  showcase: boolean;
  group: boolean;
  group_id: null;
  page_id: string;
  only_show_if_degraded: boolean;
}
type ComponentsFor = (value: unknown) => ComponentEntry[];

const isUnresolved = (i: StatusIncidentInput) => i.resolvedAt === null && i.status !== "resolved";

function incidentEntry(i: StatusIncidentInput, componentsFor: ComponentsFor, siteUrl: string) {
  const updates = [...i.updates].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const latest = updates[0]?.createdAt ?? i.updatedAt ?? i.startedAt;
  const monitoring = updates.find((u) => u.status === "monitoring");
  // A resolved time alone settles it: an incident with resolvedAt set is resolved whatever its status says.
  const resolved = !isUnresolved(i);
  const resolvedAt = resolved ? i.resolvedAt ?? latest : null;
  return {
    id: i.id,
    name: i.title,
    status: resolved ? "resolved" : INCIDENT_STATUSES.has(i.status) && i.status !== "resolved" ? i.status : "investigating",
    impact: INCIDENT_IMPACTS.has(i.impact) ? i.impact : "none",
    created_at: iso(i.startedAt),
    started_at: iso(i.startedAt),
    updated_at: iso(resolvedAt && resolvedAt > latest ? resolvedAt : latest),
    monitoring_at: monitoring ? iso(monitoring.createdAt) : null,
    resolved_at: resolvedAt ? iso(resolvedAt) : null,
    shortlink: `${siteUrl}/status/incidents/${encodeURIComponent(i.id)}`,
    page_id: PAGE_ID,
    components: componentsFor(i.components),
    incident_updates: updates.map((u) => ({
      id: u.id,
      incident_id: i.id,
      status: u.status,
      body: u.body,
      created_at: iso(u.createdAt),
      updated_at: iso(u.createdAt),
      display_at: iso(u.createdAt),
    })),
  };
}

function maintenanceEntry(m: StatusMaintenanceInput, componentsFor: ComponentsFor, siteUrl: string) {
  const completed = m.status === "completed";
  return {
    id: m.id,
    name: m.title,
    status: m.status,
    impact: "maintenance",
    body: m.body,
    created_at: iso(m.createdAt ?? m.scheduledFor),
    updated_at: iso(m.updatedAt ?? m.startedAt ?? m.scheduledFor),
    scheduled_for: iso(m.scheduledFor),
    scheduled_until: iso(m.scheduledUntil),
    started_at: m.startedAt ? iso(m.startedAt) : null,
    resolved_at: completed ? iso(m.completedAt ?? m.scheduledUntil) : null,
    shortlink: `${siteUrl}/status/maintenance/${encodeURIComponent(m.id)}`,
    page_id: PAGE_ID,
    components: componentsFor(m.components),
  };
}

/**
 * Every Statuspage v2 endpoint from one load, so all of them agree with each other and with /status.
 * The summary and unresolved list hold only open incidents; incidents.json is the 50 most recent,
 * resolved ones included. Cancelled maintenance is left out everywhere: the format has no such state,
 * and listing it as scheduled would announce work that will not happen.
 */
export function statuspageEndpoints(input: {
  report: PublicStatusReport;
  incidents: ReadonlyArray<StatusIncidentInput>;
  maintenances: ReadonlyArray<StatusMaintenanceInput>;
  siteUrl: string;
  unread?: StatuspageUnread;
}) {
  const summary = statuspageSummary(input);
  const byId = new Map(summary.components.map((c) => [c.id, c]));
  const componentsFor: ComponentsFor = (value) => ids(value).flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  const page = summary.page;

  const allIncidents = dedupe(input.incidents)
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
    .slice(0, STATUSPAGE_LIST_LIMIT)
    .map((i) => incidentEntry(i, componentsFor, input.siteUrl));
  const knownMaintenance = new Set(["scheduled", "in_progress", "completed"]);
  const allMaintenances = dedupe(input.maintenances)
    .filter((m) => knownMaintenance.has(m.status))
    .sort((a, b) => b.scheduledFor.getTime() - a.scheduledFor.getTime())
    .slice(0, STATUSPAGE_LIST_LIMIT)
    .map((m) => maintenanceEntry(m, componentsFor, input.siteUrl));
  const soonestFirst = (list: typeof allMaintenances) =>
    [...list].sort((a, b) => a.scheduled_for.localeCompare(b.scheduled_for));

  return {
    [STATUSPAGE_SUMMARY_PATH]: summary,
    [STATUSPAGE_STATUS_PATH]: statuspageStatus(summary),
    [STATUSPAGE_COMPONENTS_PATH]: { page, components: summary.components },
    [STATUSPAGE_UNRESOLVED_PATH]: { page, incidents: summary.incidents },
    [STATUSPAGE_INCIDENTS_PATH]: { page, incidents: allIncidents },
    [STATUSPAGE_UPCOMING_PATH]: { page, scheduled_maintenances: soonestFirst(summary.scheduled_maintenances.filter((m) => m.status === "scheduled")) },
    [STATUSPAGE_ACTIVE_PATH]: { page, scheduled_maintenances: soonestFirst(summary.scheduled_maintenances.filter((m) => m.status === "in_progress")) },
    [STATUSPAGE_MAINTENANCES_PATH]: { page, scheduled_maintenances: allMaintenances },
  } satisfies Record<StatuspagePath, unknown>;
}

export type StatuspagePath = (typeof STATUSPAGE_PATHS)[number];

/**
 * The endpoints that are only a list of incidents or maintenance, and so can't be answered
 * honestly when that list could not be read. summary.json, status.json and components.json
 * still answer (the component checks stand on their own) with the overall status lowered.
 */
export function statuspageUnavailable(path: StatuspagePath, unread: StatuspageUnread): "incidents" | "maintenances" | null {
  if (unread.incidents && (path === STATUSPAGE_UNRESOLVED_PATH || path === STATUSPAGE_INCIDENTS_PATH)) return "incidents";
  if (unread.maintenances && (path === STATUSPAGE_UPCOMING_PATH || path === STATUSPAGE_ACTIVE_PATH || path === STATUSPAGE_MAINTENANCES_PATH)) return "maintenances";
  return null;
}

function dedupe<T extends { id: string }>(items: ReadonlyArray<T>): T[] {
  const seen = new Map<string, T>();
  for (const item of items) if (!seen.has(item.id)) seen.set(item.id, item);
  return [...seen.values()];
}
