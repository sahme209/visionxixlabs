/**
 * Posting slots in the founder's time zone (pure). Slots are wall-clock times in America/New_York,
 * so a post stays at 1:23 PM across daylight-saving changes.
 */

export const SCHEDULE_TZ = "America/New_York";

export interface SlotRule {
  /** Days of the week, 0 = Sunday … 6 = Saturday, in the schedule's time zone. */
  days: readonly number[];
  hour: number;
  minute: number;
}

const fmt = new Intl.DateTimeFormat("en-US", { timeZone: SCHEDULE_TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short" });
const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Wall-clock parts of `d` in the schedule's time zone. */
export function zonedParts(d: Date): { y: number; m: number; day: number; hour: number; minute: number; dow: number } {
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, day: +p.day, hour: +p.hour % 24, minute: +p.minute, dow: DOW[p.weekday] };
}

/** The UTC instant of a wall-clock time in the schedule's time zone. */
export function zonedToUtc(y: number, m: number, day: number, hour: number, minute: number): Date {
  const want = Date.UTC(y, m - 1, day, hour, minute);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(new Date(guess));
    const seen = Date.UTC(p.y, p.m - 1, p.day, p.hour, p.minute);
    guess += want - seen;
  }
  return new Date(guess);
}

/** Every slot from `from` (inclusive) to `to` (exclusive), oldest first. */
export function slotsBetween(rule: SlotRule, from: Date, to: Date): Date[] {
  const out: Date[] = [];
  const start = zonedParts(new Date(from.getTime() - 86_400_000));
  for (let i = 0; i < 16; i++) {
    const noon = zonedToUtc(start.y, start.m, start.day + i, 12, 0);
    const p = zonedParts(noon);
    if (!rule.days.includes(p.dow)) continue;
    const slot = zonedToUtc(p.y, p.m, p.day, rule.hour, rule.minute);
    if (slot >= from && slot < to) out.push(slot);
  }
  return out;
}

export function nextSlot(rule: SlotRule, now: Date): Date | null {
  return slotsBetween(rule, now, new Date(now.getTime() + 15 * 86_400_000))[0] ?? null;
}

export function dayOfWeek(slot: Date): number { return zonedParts(slot).dow; }
