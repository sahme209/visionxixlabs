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
  step_targets_too_many: "One step can page at most 5 schedules or people at once.",
  step_target_repeated: "The same schedule or person is listed twice in one step.",
  step_schedule_unknown: "One step pages a schedule that no longer exists.",
  first_step_not_immediate: "The first step pages right away (0 minutes).",
  step_delays_not_increasing: "Each step must wait longer than the one before it.",
  schedule_in_use: "An escalation policy still pages this schedule. Change the policy first.",
  limit_reached: "This workspace has reached the limit for these.",
  not_found: "That no longer exists. Refresh the page.",
  page_not_found: "That page no longer exists.",
  page_not_yours: "Only someone who was paged, or an owner or admin, can acknowledge it.",
  no_next_step: "This is already the last step of the escalation policy. Hand it to someone by name instead.",
  reassign_same_person: "That person is already the one being paged.",
  page_already_handled: "Someone already acknowledged this page, or the incident is closed.",
  migration_pending: "On-call is being set up on this server. Try again in a few minutes.",
  cover_not_participant: "Only people in this rotation, or an owner or admin, can cover its shifts.",
  cover_too_long: "You can cover at most 7 days at a time.",
  override_not_yours: "Only the person covering, or an owner or admin, can hand this shift back.",
};

/** Quick cover lengths offered in the desktop app ("Cover for 1 h"). */
export const COVER_HOURS_CHOICES = [1, 4, 8] as const;

// ---------------------------------------------------------------------------
// Shift timeline (a strip of who is on call over the next days, used by the cockpit and desktop)
// ---------------------------------------------------------------------------

export interface TimelineShift { userId: string | null; from: string; until: string; kind: "rotation" | "cover"; id?: string }
export interface TimelineSegment extends TimelineShift { left: number; width: number }

/**
 * Lay shifts out on a strip from `startIso` spanning `hours`. Each segment gets its left offset and
 * width in percent (two decimals), clipped to the strip; shifts entirely outside are dropped.
 */
export function timelineSegments(shifts: readonly TimelineShift[], startIso: string, hours: number): TimelineSegment[] {
  const start = Date.parse(startIso);
  const span = hours * 3_600_000;
  if (!Number.isFinite(start) || !(span > 0)) return [];
  const end = start + span;
  const pct = (ms: number) => Math.round((ms / span) * 10_000) / 100;
  const out: TimelineSegment[] = [];
  for (const shift of shifts) {
    const a = Math.max(start, Date.parse(shift.from)), b = Math.min(end, Date.parse(shift.until));
    if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) continue;
    out.push({ ...shift, left: pct(a - start), width: pct(b - a) });
  }
  return out.sort((x, y) => x.left - y.left);
}

export interface StripSchedule {
  shiftHours: number;
  now: { userId: string | null; source: string; from: string | null; until: string | null };
  rotation?: { userId: string | null; from: string | null; until: string | null } | null;
  next: ReadonlyArray<{ userId: string; from: string; until: string }>;
  overrides: ReadonlyArray<{ id: string; userId: string; startsAt: string; endsAt: string }>;
}

/**
 * The strip one schedule draws: 3 days for shifts of a day or less, else 7 days; the rotation underneath
 * (current shift plus the next ones) and every cover laid on top. Same picture in desktop and cockpit.
 */
export function scheduleStrip(s: StripSchedule, nowIso: string): { hours: number; rotation: TimelineSegment[]; covering: TimelineSegment[] } {
  const hours = s.shiftHours <= 24 ? 72 : 7 * 24;
  const current = s.rotation ?? (s.now.source === "rotation" ? s.now : null);
  const rotationShifts: TimelineShift[] = [
    ...(current?.from && current.until ? [{ userId: current.userId, from: current.from, until: current.until, kind: "rotation" as const }] : []),
    ...s.next.filter((n) => !current?.from || n.from !== current.from).map((n) => ({ userId: n.userId, from: n.from, until: n.until, kind: "rotation" as const })),
  ];
  const covers: TimelineShift[] = s.overrides.map((o) => ({ id: o.id, userId: o.userId, from: o.startsAt, until: o.endsAt, kind: "cover" as const }));
  return { hours, rotation: timelineSegments(rotationShifts, nowIso, hours), covering: timelineSegments(covers, nowIso, hours) };
}

/**
 * What happens next to a page nobody has acknowledged: "Moves to Ben in 4:12 if nobody acknowledges",
 * or that escalation has run out. Null once the page is acknowledged or closed.
 */
export function nextStepWords(
  page: { status: string; nextEscalationAt: string | null; nextStep?: { at: string | null; userId: string | null; userIds?: string[]; scheduleName: string | null } | null },
  name: (id: string | null | undefined) => string,
  nowMs: number,
): string | null {
  if (page.status !== "triggered") return null;
  if (!page.nextStep?.at) return page.nextEscalationAt ? `Pages again in ${formatCountdown(Date.parse(page.nextEscalationAt) - nowMs)} if nobody acknowledges` : "Escalation has run out. It stays open until someone acknowledges it.";
  const more = (page.nextStep.userIds?.length ?? 1) - 1;
  const who = page.nextStep.userId ? `${name(page.nextStep.userId)}${more > 0 ? ` and ${more} more` : ""}` : page.nextStep.scheduleName ? `whoever is on call in ${page.nextStep.scheduleName}` : "the next step";
  return `Moves to ${who} in ${formatCountdown(Date.parse(page.nextStep.at) - nowMs)} if nobody acknowledges`;
}

/** "4:05" under an hour, "1 h 12 min" under a day, "2 days" beyond; "now" at or below zero. */
export function formatCountdown(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "now";
  const totalSeconds = Math.ceil(ms / 1000);
  if (totalSeconds < 3600) return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
  const minutes = Math.round(totalSeconds / 60);
  if (minutes < 24 * 60) { const h = Math.floor(minutes / 60), m = minutes % 60; return m ? `${h} h ${m} min` : `${h} h`; }
  const days = Math.round(minutes / (24 * 60));
  return `${days} day${days === 1 ? "" : "s"}`;
}

/** How long ago data was read: "just now", "40 s ago", "3 min ago". */
export function formatAgo(ms: number): string {
  if (!Number.isFinite(ms) || ms < 10_000) return "just now";
  if (ms < 60_000) return `${Math.floor(ms / 1000)} s ago`;
  const minutes = Math.floor(ms / 60_000);
  return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} h ago`;
}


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
