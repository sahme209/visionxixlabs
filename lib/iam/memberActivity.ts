/**
 * Member activity: when someone last used a workspace, so owners and admins can spot accounts nobody
 * uses any more (a common audit finding). Pure; the recorder and readers are in memberActivityServer.
 */
export const INACTIVE_AFTER_DAYS = 90;
/** At most one activity write per person and workspace in this window. */
export const ACTIVITY_WRITE_INTERVAL_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

/** True when this process hasn't recorded activity for the person in the last interval. */
export function activityWriteDue(lastWrittenMs: number | undefined, nowMs: number, intervalMs = ACTIVITY_WRITE_INTERVAL_MS): boolean {
  return lastWrittenMs === undefined || !Number.isFinite(lastWrittenMs) || nowMs - lastWrittenMs >= intervalMs || nowMs < lastWrittenMs;
}

/** The newest of the given times, or null. */
export function latestActivity(...times: ReadonlyArray<Date | string | null | undefined>): Date | null {
  let best: Date | null = null;
  for (const t of times) {
    if (!t) continue;
    const d = t instanceof Date ? t : new Date(t);
    if (Number.isFinite(d.getTime()) && (!best || d > best)) best = d;
  }
  return best;
}

export type MemberActivity =
  | { state: "active"; days: number }
  | { state: "inactive"; days: number }
  /** Nothing recorded since activity tracking began; treated as unknown, never as inactive. */
  | { state: "unknown" };

/**
 * Active within the window, or inactive past it. A pending invite has no activity to judge. Someone
 * never seen is inactive only once the window has passed since they joined and since tracking began,
 * so a new member or an old one from before tracking is never flagged too early.
 */
export function memberActivity(input: { lastActiveAt: Date | null; acceptedAt: Date | null }, now: Date, inactiveDays = INACTIVE_AFTER_DAYS): MemberActivity {
  if (!input.lastActiveAt) {
    if (!input.acceptedAt) return { state: "unknown" };
    const start = Math.max(input.acceptedAt.getTime(), TRACKING_STARTED.getTime());
    const days = Math.floor((now.getTime() - start) / DAY_MS);
    return days >= inactiveDays ? { state: "inactive", days } : { state: "unknown" };
  }
  const days = Math.max(0, Math.floor((now.getTime() - input.lastActiveAt.getTime()) / DAY_MS));
  return days >= inactiveDays ? { state: "inactive", days } : { state: "active", days };
}

/** Browser activity has been recorded from this date; before it, missing activity proves nothing. */
export const TRACKING_STARTED = new Date("2026-12-06T00:00:00Z");

export function activityLabel(a: MemberActivity): string {
  if (a.state === "unknown") return "no activity recorded yet";
  if (a.state === "inactive") return `inactive ${a.days}+ days`;
  return a.days === 0 ? "active today" : a.days === 1 ? "active yesterday" : `active ${a.days} days ago`;
}
