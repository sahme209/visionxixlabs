/**
 * Scheduled maintenance on the public status page (pure; no I/O).
 *
 * A person announces a window ahead of time; from then on it runs itself: the window starts
 * and completes on schedule, subscribers get one email when it is announced, about an hour
 * before it starts, when it starts and when it is over (or cancelled), and the incident
 * autopilot does not open an automatic incident for a component inside its own window.
 * Measured status is never hidden: samples and uptime bars still record what was checked.
 */
import { z } from "zod";
import { STATUS_COMPONENT_IDS } from "./statusComponents";

export const MAINTENANCE_STATUSES = ["scheduled", "in_progress", "completed", "cancelled"] as const;
export type MaintenanceStatus = (typeof MAINTENANCE_STATUSES)[number];
export type MaintenanceNotice = "scheduled" | "reminder" | "started" | "completed" | "cancelled";

const MIN = 60_000;
/** Reminder goes out once the start is this close (the cron runs every 5 minutes). */
export const MAINTENANCE_REMINDER_MS = 60 * MIN;
export const MAINTENANCE_MAX_WINDOW_MS = 24 * 60 * MIN;
export const MAINTENANCE_MAX_LEAD_MS = 90 * 24 * 60 * MIN;

const componentIds = z.array(z.enum(STATUS_COMPONENT_IDS as [string, ...string[]])).max(12).transform((a) => [...new Set(a)]);
const isoDate = z.string().datetime({ offset: true }).transform((s) => new Date(s));

export const newMaintenanceSchema = z.object({
  title: z.string().trim().min(4).max(140),
  body: z.string().trim().min(4).max(4000),
  components: componentIds.default([]),
  scheduledFor: isoDate,
  scheduledUntil: isoDate,
}).strict();

export type NewMaintenance = z.infer<typeof newMaintenanceSchema>;

/** Why a window can't be announced, or null when it can. */
export function windowProblem(w: { scheduledFor: Date; scheduledUntil: Date }, now: Date): "starts_in_past" | "ends_before_start" | "too_long" | "too_far_ahead" | null {
  const start = w.scheduledFor.getTime(), end = w.scheduledUntil.getTime();
  if (start < now.getTime() - 5 * MIN) return "starts_in_past";
  if (end <= start) return "ends_before_start";
  if (end - start > MAINTENANCE_MAX_WINDOW_MS) return "too_long";
  if (start - now.getTime() > MAINTENANCE_MAX_LEAD_MS) return "too_far_ahead";
  return null;
}

export interface MaintenanceRow {
  id: string;
  title: string;
  status: string;
  components: string[];
  scheduledFor: Date;
  scheduledUntil: Date;
  notices: MaintenanceNotice[];
}

export type MaintenanceAction =
  | { kind: "start"; id: string }
  | { kind: "complete"; id: string }
  | { kind: "notify"; id: string; notice: MaintenanceNotice };

/** Notices already sent, read defensively from stored JSON. */
export function readNotices(raw: unknown): MaintenanceNotice[] {
  const ok = new Set<MaintenanceNotice>(["scheduled", "reminder", "started", "completed", "cancelled"]);
  return Array.isArray(raw) ? [...new Set(raw.filter((x): x is MaintenanceNotice => typeof x === "string" && ok.has(x as MaintenanceNotice)))] : [];
}

/**
 * What the 5-minute run should do now. A window found late still moves forward in order
 * (start, then complete) and never sends a reminder for a start that has already passed.
 */
export function planMaintenance(rows: readonly MaintenanceRow[], now: Date): MaintenanceAction[] {
  const t = now.getTime();
  const out: MaintenanceAction[] = [];
  for (const m of rows) {
    const sent = new Set(m.notices);
    const start = m.scheduledFor.getTime(), end = m.scheduledUntil.getTime();
    if (m.status === "scheduled") {
      if (t >= start) {
        out.push({ kind: "start", id: m.id });
        if (t >= end) out.push({ kind: "complete", id: m.id });
      } else if (start - t <= MAINTENANCE_REMINDER_MS && !sent.has("reminder")) {
        out.push({ kind: "notify", id: m.id, notice: "reminder" });
      }
    } else if (m.status === "in_progress" && t >= end) {
      out.push({ kind: "complete", id: m.id });
    }
  }
  return out;
}

/**
 * True when the announcement goes out so close to the start that a separate reminder would
 * just repeat it; the announcement then also counts as the reminder.
 */
export function reminderRedundant(announcedAt: Date, scheduledFor: Date): boolean {
  return scheduledFor.getTime() - announcedAt.getTime() <= MAINTENANCE_REMINDER_MS;
}

/** Components inside a window that is in progress now: the autopilot opens no incident for them. */
export function componentsInMaintenance(rows: readonly Pick<MaintenanceRow, "status" | "components" | "scheduledFor" | "scheduledUntil">[], now: Date): Set<string> {
  const t = now.getTime();
  const ids = new Set<string>();
  for (const m of rows) {
    if (m.status === "cancelled" || m.status === "completed") continue;
    if (t >= m.scheduledFor.getTime() && t < m.scheduledUntil.getTime()) for (const c of m.components) ids.add(c);
  }
  return ids;
}

const utc = (d: Date) => `${d.toISOString().replace("T", " ").slice(0, 16)} UTC`;

export interface MaintenanceEmailInput {
  notice: MaintenanceNotice;
  maintenance: { id: string; title: string; body: string; scheduledFor: Date; scheduledUntil: Date; componentLabels: string[] };
  siteUrl: string;
  unsubscribeUrl: string;
}

export function maintenanceEmail(i: MaintenanceEmailInput): { subject: string; text: string } {
  const m = i.maintenance;
  const prefix = { scheduled: "Scheduled maintenance", reminder: "Maintenance starts soon", started: "Maintenance started", completed: "Maintenance complete", cancelled: "Maintenance cancelled" }[i.notice];
  const lead = {
    scheduled: "We've scheduled maintenance.",
    reminder: "Scheduled maintenance starts in about an hour.",
    started: "Scheduled maintenance has started.",
    completed: "Scheduled maintenance is complete.",
    cancelled: "This scheduled maintenance is cancelled. Nothing will change in this window.",
  }[i.notice];
  const lines = [
    m.title,
    `Window: ${utc(m.scheduledFor)} to ${utc(m.scheduledUntil)}.`,
    ...(m.componentLabels.length ? [`Affects: ${m.componentLabels.join(", ")}.`] : []),
    "",
    lead,
    ...(i.notice === "scheduled" || i.notice === "reminder" ? ["", m.body.trim().slice(0, 4_000)] : []),
    "",
    `Details: ${i.siteUrl}/status/maintenance/${encodeURIComponent(m.id)}`,
    "",
    `You get these because you subscribed on ${i.siteUrl}/status. Choose which components you hear about, or unsubscribe in one click: ${i.unsubscribeUrl}`,
  ];
  return { subject: `[V19 status] ${prefix}: ${m.title}`.slice(0, 200), text: lines.join("\n") };
}
