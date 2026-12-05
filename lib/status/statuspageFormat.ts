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
export function statuspageSummary(input: {
  report: PublicStatusReport;
  incidents: ReadonlyArray<StatusIncidentInput>;
  maintenances: ReadonlyArray<StatusMaintenanceInput>;
  siteUrl: string;
}) {
  const { report, siteUrl } = input;
  const updatedAt = report.generatedAt;
  const inMaintenance = new Set(input.maintenances.filter((m) => m.status === "in_progress").flatMap((m) => ids(m.components)));
  const availability = report.components.filter((c) => !c.informational);

  const components = availability.map((c, i) => {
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

  const incidents = input.incidents
    .filter((i) => i.resolvedAt === null && i.status !== "resolved")
    .map((i) => {
      const updates = [...i.updates].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const latest = updates[0]?.createdAt ?? i.updatedAt ?? i.startedAt;
      const monitoring = updates.find((u) => u.status === "monitoring");
      return {
        id: i.id,
        name: i.title,
        status: INCIDENT_STATUSES.has(i.status) ? i.status : "investigating",
        impact: INCIDENT_IMPACTS.has(i.impact) ? i.impact : "none",
        created_at: iso(i.startedAt),
        started_at: iso(i.startedAt),
        updated_at: iso(latest),
        monitoring_at: monitoring ? iso(monitoring.createdAt) : null,
        resolved_at: null,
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
    });

  const scheduledMaintenances = input.maintenances
    .filter((m) => m.status === "scheduled" || m.status === "in_progress")
    .map((m) => ({
      id: m.id,
      name: m.title,
      status: m.status,
      impact: "maintenance",
      body: m.body,
      scheduled_for: iso(m.scheduledFor),
      scheduled_until: iso(m.scheduledUntil),
      started_at: m.startedAt ? iso(m.startedAt) : null,
      shortlink: `${siteUrl}/status/maintenance/${encodeURIComponent(m.id)}`,
      page_id: PAGE_ID,
      components: componentsFor(m.components),
    }));

  return {
    page: { id: PAGE_ID, name: "V19", url: `${siteUrl}/status`, time_zone: "Etc/UTC", updated_at: updatedAt },
    status: overallStatus(report, incidents, scheduledMaintenances.some((m) => m.status === "in_progress")),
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
  if (maintenanceInProgress) return { indicator: "maintenance", description: "Maintenance in progress" };
  return { indicator: "none", description: "All systems operational" };
}

/** The short status.json: just the page and the overall status. */
export function statuspageStatus(summary: StatuspageSummary) {
  return { page: summary.page, status: summary.status };
}
