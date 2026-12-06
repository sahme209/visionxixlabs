/**
 * Booking facts and free-slot finding for V19 change tickets: when an environment allows deploys
 * (change windows), when it refuses them (freezes) and what is already booked. Uses the same rules the
 * deploy gates enforce, so a suggested slot is never one a deploy there would be refused in. The
 * calendar people look at is the deploy calendar (lib/deployCalendar); tickets book slots on it.
 * Pure: no I/O, no clock reads.
 */
import { freezesBetween, parseChangeWindowRule, windowsBetween } from "@/lib/releaseops/environmentChangeWindow";

const DAY = 86_400_000;
export const OPEN_STATES = ["awaiting_approval", "approved"] as const;

export interface Span { start: number; end: number }


export const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;
const iso = (t: number) => new Date(t).toISOString();

/** Parsed environment rule as concrete spans over [from, from + days). */
export function environmentSpans(rule: unknown, from: number, days: number): { windows: Span[] | null; freezes: Array<Span & { reason: string }>; unreadable: boolean } {
  const parsed = parseChangeWindowRule(rule);
  if (parsed.kind === "none") return { windows: null, freezes: [], unreadable: false };
  if (parsed.kind === "unreadable") return { windows: [], freezes: [], unreadable: true };
  return {
    windows: windowsBetween(parsed.rule, from, days),
    freezes: freezesBetween(parsed.rule, from, days).map((f) => ({ start: Date.parse(f.startUtc), end: Date.parse(f.endUtc), reason: f.reason })),
    unreadable: false,
  };
}

/** Parts of `s` not covered by any window (whole of `s` when windows is an empty list). */
function uncovered(s: Span, windows: Span[] | null): boolean {
  if (windows === null) return false;
  let cursor = s.start;
  for (const w of [...windows].sort((a, b) => a.start - b.start)) {
    if (w.end <= cursor) continue;
    if (w.start > cursor) return true;
    cursor = w.end;
    if (cursor >= s.end) return false;
  }
  return cursor < s.end;
}

/** Facts about one booking against its environment's rule and the other bookings there. */
export function bookingFacts(s: Span, env: { windows: Span[] | null; freezes: Array<Span & { reason: string }>; unreadable: boolean }, others: Array<Span & { key: string }>) {
  const freeze = env.freezes.find((f) => overlaps(f, s)) ?? null;
  return {
    freeze: freeze ? freeze.reason : env.unreadable ? "the change window rule can't be read" : null,
    outsideWindows: !env.unreadable && uncovered(s, env.windows),
    overlapping: others.filter((o) => overlaps(o, s)),
  };
}

export interface SlotHistory { at: Date; failed: boolean }
export interface Slot { start: string; end: string; failureNote: string | null }
const STEP = 30 * 60_000;
/** Deploys needed in an hour of the day before V19 says anything about how that hour went. */
export const MIN_HOUR_SAMPLES = 5;

/**
 * Free slots of `minutes` on one environment over the next `days`: inside a change window (when the
 * environment has windows), outside every freeze, and clear of other open bookings. One slot per free
 * stretch, earliest first. `quietest` is the free slot whose hour of day (UTC) had the lowest share of
 * failed deploys here in the history given, when that hour has at least MIN_HOUR_SAMPLES deploys and
 * is strictly better than the earliest slot's hour; otherwise null (no claim without data).
 */
export function findSlots(input: { changeWindowRule: unknown; minutes: number; from: Date; days: number; booked: Span[]; history: SlotHistory[]; limit?: number }): { slots: Slot[]; quietest: Slot | null; ruleUnreadable: boolean } {
  const minutes = Math.max(15, Math.min(24 * 60, Math.floor(input.minutes)));
  const days = Math.max(1, Math.min(30, Math.floor(input.days)));
  const len = minutes * 60_000;
  const first = Math.ceil(input.from.getTime() / STEP) * STEP;
  const env = environmentSpans(input.changeWindowRule, first - DAY, days + 2);
  if (env.unreadable) return { slots: [], quietest: null, ruleUnreadable: true };
  const byHour = new Map<number, { n: number; failed: number }>();
  for (const h of input.history) { const k = h.at.getUTCHours(); const b = byHour.get(k) ?? { n: 0, failed: 0 }; b.n += 1; if (h.failed) b.failed += 1; byHour.set(k, b); }
  const rate = (t: number) => { const b = byHour.get(new Date(t).getUTCHours()); return b && b.n >= MIN_HOUR_SAMPLES ? b.failed / b.n : null; };
  const note = (t: number) => { const b = byHour.get(new Date(t).getUTCHours()); return b && b.n >= MIN_HOUR_SAMPLES ? `${b.failed} of ${b.n} deploys here starting at this hour (UTC) failed` : null; };
  const fits = (s: Span) => (env.windows === null || env.windows.some((w) => w.start <= s.start && s.end <= w.end)) && !env.freezes.some((f) => overlaps(f, s)) && !input.booked.some((b) => overlaps(b, s));
  const limit = Math.max(1, Math.min(10, input.limit ?? 5));
  const slots: Slot[] = [];
  let quiet: { t: number; r: number } | null = null;
  let inStretch = false;
  for (let t = first; t < first + days * DAY; t += STEP) {
    const s = { start: t, end: t + len };
    if (!fits(s)) { inStretch = false; continue; }
    const r = rate(t);
    if (r !== null && (!quiet || r < quiet.r)) quiet = { t, r };
    if (inStretch) continue;
    inStretch = true;
    if (slots.length < limit) slots.push({ start: iso(t), end: iso(t + len), failureNote: note(t) });
  }
  const earliestRate = slots.length ? rate(Date.parse(slots[0].start)) : null;
  const quietest = quiet && (earliestRate === null || quiet.r < earliestRate) && iso(quiet.t) !== slots[0]?.start
    ? { start: iso(quiet.t), end: iso(quiet.t + len), failureNote: note(quiet.t) } : null;
  return { slots, quietest, ruleUnreadable: false };
}
