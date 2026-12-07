/**
 * Every public incident from the last 12 months as a CSV: the "list your incidents" answer a
 * vendor review asks for. Pure: it writes only what /status already publishes (title, impact,
 * components, times, status, number of updates, link). An incident still open has no resolved
 * time and no duration, never a made-up one, and automatic incidents are labelled as such.
 */
import { INCIDENT_AUTOPILOT_ACTOR } from "./incidentAutopilot";
import { componentLabel, incidentImpactText, incidentStatusText } from "./statusComponents";
import { incidentDuration } from "./statusHistory";

export const INCIDENT_REGISTER_CSV_PATH = "/status/incidents.csv";
/** How far back the register reaches. */
export const INCIDENT_REGISTER_DAYS = 365;

export interface IncidentRegisterInput {
  readonly id: string;
  readonly title: string;
  readonly impact: string;
  readonly status: string;
  readonly components: unknown;
  readonly startedAt: Date;
  readonly resolvedAt: Date | null;
  readonly createdByUserId: string;
  readonly updateCount: number;
  /** When the first public update was posted; null when none has been. */
  readonly firstUpdateAt?: Date | null;
}

function cell(value: string | number): string {
  const text = String(value);
  // A leading =, +, - or @ would run as a formula in a spreadsheet, so it is quoted away.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Who opened an incident, as /status and the register say it: an automatic check or the V19 team. */
export function incidentOpenedBy(createdByUserId: string): "Automatic check" | "V19 team" {
  return createdByUserId === INCIDENT_AUTOPILOT_ACTOR ? "Automatic check" : "V19 team";
}

/**
 * Minutes from the start of an incident to its first public update, the number a vendor review
 * asks for when it checks how quickly customers were told. Null when no update has been posted,
 * never a made-up figure. An update dated before the start (backfilled incident) counts as 0.
 */
export function firstUpdateMinutes(startedAt: Date, firstUpdateAt: Date | null | undefined): number | null {
  if (!firstUpdateAt) return null;
  return Math.max(0, Math.round((firstUpdateAt.getTime() - startedAt.getTime()) / 60000));
}

/**
 * The same first-update fact in words, as /status and each incident page show it. Takes the
 * incident's updates in any order and uses the earliest one.
 */
export function firstPublicUpdateText(startedAt: Date, updates: readonly { readonly createdAt: Date }[]): string {
  if (!updates.length) return "No public update yet";
  const first = updates.reduce((a, b) => (b.createdAt.getTime() < a.createdAt.getTime() ? b : a)).createdAt;
  return firstUpdateMinutes(startedAt, first) === 0 ? "First public update at the start" : `First public update ${incidentDuration(startedAt, first, first)} after it started`;
}

/**
 * Median minutes from start to first public update across incidents that have at least one
 * update, with how many were counted. Null when none have an update: never a made-up figure.
 */
export function medianFirstUpdate(incidents: readonly { readonly startedAt: Date; readonly updates: readonly { readonly createdAt: Date }[] }[]): { minutes: number; counted: number } | null {
  const mins = incidents
    .filter((i) => i.updates.length > 0)
    .map((i) => firstUpdateMinutes(i.startedAt, i.updates.reduce((a, b) => (b.createdAt.getTime() < a.createdAt.getTime() ? b : a)).createdAt) as number)
    .sort((a, b) => a - b);
  if (!mins.length) return null;
  const mid = Math.floor(mins.length / 2);
  return { minutes: mins.length % 2 ? mins[mid] : Math.round((mins[mid - 1] + mins[mid]) / 2), counted: mins.length };
}

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

/** The earliest start time the register includes. */
export function incidentRegisterSince(now: Date): Date {
  return new Date(now.getTime() - INCIDENT_REGISTER_DAYS * 24 * 60 * 60 * 1000);
}

/** A real calendar date written as YYYY-MM-DD (the `?since=` value a reviewer passes). */
export function isIncidentSinceDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * The earliest start time a download includes: 12 months back, or the start (00:00 UTC) of the
 * reviewer's `since` date if that is later. A `since` date never reaches further back than 12 months.
 */
export function incidentRegisterFrom(now: Date, since?: string | null): Date {
  const floor = incidentRegisterSince(now);
  if (!isIncidentSinceDate(since)) return floor;
  const from = new Date(`${since}T00:00:00Z`);
  return from.getTime() > floor.getTime() ? from : floor;
}

/** Newest incident first; only incidents that started inside the window (from `since` when given). */
export function incidentRegisterCsv(incidents: readonly IncidentRegisterInput[], siteUrl: string, now: Date, sinceDate?: string | null): string {
  const origin = siteUrl.replace(/\/+$/, "");
  const since = incidentRegisterFrom(now, sinceDate).getTime();
  const header = ["Incident", "Title", "Impact", "Components", "Opened by", "Started (UTC)", "Resolved (UTC)", "Duration (minutes)", "Current status", "Updates published", "First update (minutes after start)", "Link"];
  const rows = [...incidents]
    .filter((i) => i.startedAt.getTime() >= since && i.startedAt.getTime() <= now.getTime())
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
    .map((i) => {
      const comps = Array.isArray(i.components) ? i.components.filter((c): c is string => typeof c === "string").map(componentLabel).join("; ") : "";
      const resolved = i.resolvedAt && i.resolvedAt.getTime() >= i.startedAt.getTime() ? i.resolvedAt : null;
      return [
        i.id,
        i.title,
        incidentImpactText(i.impact),
        comps || "Not specified",
        incidentOpenedBy(i.createdByUserId),
        iso(i.startedAt),
        resolved ? iso(resolved) : "Still open",
        resolved ? Math.round((resolved.getTime() - i.startedAt.getTime()) / 60000) : "",
        resolved ? "Resolved" : incidentStatusText(i.status),
        i.updateCount,
        firstUpdateMinutes(i.startedAt, i.firstUpdateAt) ?? "No update yet",
        `${origin}/status/incidents/${encodeURIComponent(i.id)}`,
      ];
    });
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\n") + "\n";
}
