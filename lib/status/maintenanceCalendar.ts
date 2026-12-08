/**
 * Scheduled maintenance as an iCalendar (RFC 5545) feed, so an on-call team can subscribe once in
 * Google Calendar, Outlook or Apple Calendar and see every V19 maintenance window next to their own
 * changes. Pure; the route loads the rows.
 *
 * Same rules as /status and the Statuspage endpoints: cancelled windows are never listed (a
 * subscribed calendar drops the event on its next refresh), and the times are the window as
 * scheduled. Completed windows stay for 30 days so last week's calendar still explains a blip.
 */
import { componentLabel } from "./statusComponents";

export const MAINTENANCE_CALENDAR_PATH = "/status/maintenance.ics";
export const MAINTENANCE_CALENDAR_KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface MaintenanceCalendarRow {
  id: string;
  title: string;
  body: string;
  status: string;
  components: unknown;
  scheduledFor: Date;
  scheduledUntil: Date;
  updatedAt?: Date;
}

const LISTED = new Set(["scheduled", "in_progress", "completed"]);

/** Which rows go in the feed: not cancelled, and not finished more than 30 days ago. Earliest first, one per id. */
export function calendarRows<T extends MaintenanceCalendarRow>(rows: readonly T[], now: Date): T[] {
  const cutoff = now.getTime() - MAINTENANCE_CALENDAR_KEEP_DAYS * DAY_MS;
  const seen = new Map<string, T>();
  for (const r of rows) {
    if (!LISTED.has(r.status) || r.scheduledUntil.getTime() < cutoff || seen.has(r.id)) continue;
    seen.set(r.id, r);
  }
  return [...seen.values()].sort((a, b) => a.scheduledFor.getTime() - b.scheduledFor.getTime());
}

/** RFC 5545 3.3.11: escape backslash, semicolon, comma and newlines in TEXT values. */
export function icsText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** RFC 5545 3.1: lines longer than 75 octets are folded with CRLF and one space, never inside a UTF-8 character. */
const encoder = new TextEncoder();

export function foldLine(line: string): string {
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74;
    if (bytes + size > limit) {
      out.push(current);
      current = "";
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join("\r\n ");
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

const statusLine: Record<string, string> = {
  scheduled: "Scheduled.",
  in_progress: "In progress now.",
  completed: "Completed.",
};

function components(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((c): c is string => typeof c === "string").map(componentLabel) : [];
}

export function maintenanceCalendar(siteUrl: string, rows: readonly MaintenanceCalendarRow[], now: Date): string {
  const origin = siteUrl.replace(/\/$/, "");
  const host = new URL(origin).hostname;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Vision XIX Labs//V19 status//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:V19 scheduled maintenance",
    `X-WR-CALDESC:${icsText(`Maintenance windows for the hosted V19 service, from ${origin}/status. Cancelled windows are removed.`)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const r of calendarRows(rows, now)) {
    const url = `${origin}/status/maintenance/${encodeURIComponent(r.id)}`;
    const affected = components(r.components);
    const description = [
      statusLine[r.status] ?? "",
      affected.length ? `Affects: ${affected.join(", ")}.` : "",
      r.body.trim(),
      `Details and updates: ${url}`,
    ].filter(Boolean).join("\n\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${r.id}@${host}`,
      `DTSTAMP:${stamp(r.updatedAt ?? now)}`,
      `DTSTART:${stamp(r.scheduledFor)}`,
      `DTEND:${stamp(r.scheduledUntil)}`,
      `SUMMARY:${icsText(`V19 maintenance: ${r.title}`)}`,
      `DESCRIPTION:${icsText(description)}`,
      `URL:${url}`,
      "STATUS:CONFIRMED",
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
