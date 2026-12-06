/**
 * V19 On-call words and choices shared by the cockpit, the desktop app and the server. No Node APIs,
 * so browser code can import it (the kernel itself uses node:crypto for acknowledge links).
 */

export const SEVERITIES = ["low", "medium", "high", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];
export const isSeverity = (value: unknown): value is Severity => typeof value === "string" && (SEVERITIES as readonly string[]).includes(value);


export const SHIFT_HOURS_CHOICES = [8, 12, 24, 72, 168, 336] as const;


// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

export function describeShiftLength(hours: number): string {
  if (hours === 168) return "1 week";
  if (hours === 336) return "2 weeks";
  if (hours % 24 === 0) return `${hours / 24} day${hours === 24 ? "" : "s"}`;
  return `${hours} hours`;
}

export function describeStepDelay(minutes: number): string {
  if (minutes === 0) return "Right away";
  if (minutes < 60) return `After ${minutes} minute${minutes === 1 ? "" : "s"}`;
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return `After ${h} hour${h === 1 ? "" : "s"}${m ? ` ${m} minutes` : ""}`;
}

export const ON_CALL_ERRORS: Record<string, string> = {
  workspace_admin_required: "Only owners and admins change on-call schedules and escalation.",
  name_required: "Give it a name of up to 80 characters.",
  time_zone_invalid: "Pick a time zone from the list.",
  start_invalid: "Pick when the first shift starts.",
  shift_length_invalid: "Pick a shift length from the list.",
  participants_required: "Add 1 to 30 people to the rotation.",
  participant_not_member: "Everyone on call must be a member of this workspace.",
  participant_repeated: "The same person can't take two shifts in a row. Reorder the rotation.",
  window_invalid: "The override must end after it starts.",
  window_in_past: "That override would already be over.",
  window_too_long: "An override can cover at most 31 days.",
  severities_required: "Pick at least one incident severity to page for.",
  repeat_invalid: "Repeat the policy 0 to 3 times.",
  steps_required: "Add 1 to 5 steps.",
  step_delay_invalid: "Each step waits 0 to 1,440 minutes.",
  step_target_invalid: "Each step pages a schedule or a person.",
  step_schedule_unknown: "One step pages a schedule that no longer exists.",
  first_step_not_immediate: "The first step pages right away (0 minutes).",
  step_delays_not_increasing: "Each step must wait longer than the one before it.",
  schedule_in_use: "An escalation policy still pages this schedule. Change the policy first.",
  limit_reached: "This workspace has reached the limit for these.",
  not_found: "That no longer exists. Refresh the page.",
  page_not_found: "That page no longer exists.",
  page_not_yours: "Only someone who was paged, or an owner or admin, can acknowledge it.",
  page_already_handled: "Someone already acknowledged this page, or the incident is closed.",
  migration_pending: "On-call is being set up on this server. Try again in a few minutes.",
};


export function severityLabel(severity: string | null | undefined): string {
  return severity ? severity[0].toUpperCase() + severity.slice(1) : "Unknown";
}

export function pageStatusLabel(status: string): string {
  return status === "triggered" ? "Waiting for someone to acknowledge" : status === "acknowledged" ? "Acknowledged" : status === "resolved" ? "Closed" : status;
}

/** A short local date and time, in the schedule's time zone when given. */
export function formatOnCallWindow(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone, timeZoneName: timeZone ? "short" : undefined }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace("T", " ");
  }
}
