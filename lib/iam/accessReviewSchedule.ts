/**
 * Recurring access reviews (pure kernel, browser-safe, no I/O).
 *
 * An owner or admin turns on a schedule (monthly, quarterly, twice a year or yearly). At the start of each
 * period V19 opens an access review campaign on its own: same snapshot, same rules, same signed report as
 * one started by hand, with a due date a set number of days later. A review that is still open after its
 * due date gets one reminder (email to owners and admins, a webhook and an audit entry). If the previous
 * review is still open when the next one is due, V19 does not stack a second one; it records the skip.
 */
export const REVIEW_CADENCES = ["monthly", "quarterly", "semiannual", "annual"] as const;
export type ReviewCadence = (typeof REVIEW_CADENCES)[number];
export const REVIEW_CADENCE_LABELS: Record<ReviewCadence, string> = {
  monthly: "Every month", quarterly: "Every quarter", semiannual: "Twice a year", annual: "Every year",
};
export const DEFAULT_REVIEW_DUE_DAYS = 14;
export const DEFAULT_REVIEW_UNUSED_DAYS = 90;
/** Reviews open at 14:00 UTC on the first day of the period (morning in the Americas, afternoon in Europe). */
export const REVIEW_START_HOUR_UTC = 14;
/** The service records which schedule opened a campaign with this actor id in the audit log. */
export const SCHEDULER_ACTOR = "system:access-review-schedule";

const monthsIn: Record<ReviewCadence, number> = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };

export function isReviewCadence(v: unknown): v is ReviewCadence {
  return typeof v === "string" && (REVIEW_CADENCES as readonly string[]).includes(v);
}

/** First instant (UTC midnight) of the period that contains `at`. */
export function reviewPeriodStart(cadence: ReviewCadence, at: Date): Date {
  const y = at.getUTCFullYear(), m = at.getUTCMonth(), n = monthsIn[cadence];
  return new Date(Date.UTC(y, m - (m % n), 1));
}

/** When the next review opens: the start of the next period, at REVIEW_START_HOUR_UTC. */
export function nextReviewAt(cadence: ReviewCadence, at: Date): Date {
  const start = reviewPeriodStart(cadence, at);
  const next = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + monthsIn[cadence], 1, REVIEW_START_HOUR_UTC));
  return next;
}

/** "2027-01", "2027 Q1", "2027 H1" or "2027", followed by "access review". */
export function scheduledReviewName(cadence: ReviewCadence, at: Date): string {
  const start = reviewPeriodStart(cadence, at), y = start.getUTCFullYear(), m = start.getUTCMonth();
  const period = cadence === "monthly" ? `${y}-${String(m + 1).padStart(2, "0")}`
    : cadence === "quarterly" ? `${y} Q${Math.floor(m / 3) + 1}`
    : cadence === "semiannual" ? `${y} H${m < 6 ? 1 : 2}`
    : String(y);
  return `${period} access review`;
}

export function scheduledDueAt(openedAt: Date, dueDays: number): Date {
  return new Date(openedAt.getTime() + dueDays * 86_400_000);
}

export type ScheduleInputCheck =
  | { ok: true; enabled: boolean; cadence: ReviewCadence; dueDays: number; unusedDays: number }
  | { ok: false; error: "invalid_cadence" | "invalid_due_days" | "invalid_unused_days" | "due_after_next_review" };

const intIn = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/**
 * Validates a schedule. Due in 3–60 days, unused-access threshold 7–365 days, and the due date must fall
 * before the next review would open (a monthly review can't be due in 45 days).
 */
export function checkReviewScheduleInput(input: { enabled?: unknown; cadence?: unknown; dueDays?: unknown; unusedDays?: unknown }): ScheduleInputCheck {
  const enabled = input.enabled !== false;
  if (!isReviewCadence(input.cadence)) return { ok: false, error: "invalid_cadence" };
  const dueDays = input.dueDays === undefined ? DEFAULT_REVIEW_DUE_DAYS : input.dueDays;
  if (!intIn(dueDays, 3, 60)) return { ok: false, error: "invalid_due_days" };
  const unusedDays = input.unusedDays === undefined ? DEFAULT_REVIEW_UNUSED_DAYS : input.unusedDays;
  if (!intIn(unusedDays, 7, 365)) return { ok: false, error: "invalid_unused_days" };
  // The shortest period (28 days in February) bounds a monthly review.
  if ((dueDays as number) >= monthsIn[input.cadence] * 28) return { ok: false, error: "due_after_next_review" };
  return { ok: true, enabled, cadence: input.cadence, dueDays: dueDays as number, unusedDays: unusedDays as number };
}

/** An open review past its due date that hasn't been reminded about yet. */
export function needsOverdueReminder(c: { status: string; dueAt: Date | null; remindedAt: Date | null }, now: Date): boolean {
  return c.status === "open" && !!c.dueAt && c.dueAt.getTime() < now.getTime() && !c.remindedAt;
}

export type ScheduleRunStatus = "opened" | "skipped_open_review" | "failed";

export interface ReviewScheduleView {
  enabled: boolean; cadence: ReviewCadence; dueDays: number; unusedDays: number; nextRunAt: string | null;
  lastRunAt: string | null; lastStatus: ScheduleRunStatus | null; lastCampaignId: string | null; updatedAt: string; updatedByUserId: string;
}

/** One line for the cockpit and desktop: what will happen next. */
export function reviewScheduleSummary(s: ReviewScheduleView | null): string {
  if (!s || !s.enabled) return "No recurring review. Start one by hand, or turn on a schedule.";
  const next = s.nextRunAt ? new Date(s.nextRunAt).toISOString().slice(0, 10) : "soon";
  return `${REVIEW_CADENCE_LABELS[s.cadence]}. Next review opens ${next} and is due ${s.dueDays} days later.`;
}

export function lastRunText(s: ReviewScheduleView | null): string | null {
  if (!s?.lastRunAt || !s.lastStatus) return null;
  const day = s.lastRunAt.slice(0, 10);
  if (s.lastStatus === "opened") return `Last review opened ${day}.`;
  if (s.lastStatus === "skipped_open_review") return `On ${day} the scheduled review wasn't opened because the previous one was still open.`;
  return `On ${day} the scheduled review couldn't be opened. V19 retries every hour for a day, then waits for the next period.`;
}

export function reviewScheduleErrorText(error: string | undefined): string {
  switch (error) {
    case "invalid_cadence": return "Choose how often to review access.";
    case "invalid_due_days": return "Give reviewers between 3 and 60 days.";
    case "invalid_unused_days": return "Choose between 7 and 365 days for unused access.";
    case "due_after_next_review": return "The due date has to fall before the next review opens. Pick fewer days.";
    case "workspace_admin_required": return "Only workspace owners and admins can change the review schedule.";
    default: return "The review schedule couldn't be saved. Try again shortly.";
  }
}
