/**
 * Deploy calendar round 6 — repeating slots and changes to a booked slot. Pure kernel, no I/O.
 *
 * Repeating slots are how a team books a release train: "every Tuesday 14:00, 30 minutes, the next 8
 * weeks". Each occurrence is an ordinary slot, checked against the gate on its own, sharing one series
 * id so the rest of the train can be cancelled together. The time of day stays the same on the wall
 * clock of the person who booked it, so a train doesn't drift an hour when the clocks change.
 *
 * A booked slot can also be changed in place (the plan slipped by an hour), handed to a teammate
 * (someone else will do the deploy) or freed early (done; give the rest back). The slot keeps its id,
 * so links to it survive, and the audit record keeps what it was before.
 */
import { BOOK_AHEAD_DAYS, parseSlotInput, type CalendarSlot, type SlotInput, type SlotInputError } from "./calendarKernel";

const MINUTE = 60_000;
const DAY = 86_400_000;

export type RepeatEvery = "day" | "weekday" | "week" | "two_weeks";
export const REPEAT_EVERY: readonly RepeatEvery[] = ["day", "weekday", "week", "two_weeks"];
export const REPEAT_LABEL: Record<RepeatEvery, string> = { day: "Every day", weekday: "Every weekday", week: "Every week", two_weeks: "Every two weeks" };
/** A series is 2 to 26 slots (the first one included). */
export const SERIES_MIN = 2;
export const SERIES_MAX = 26;

export interface SlotRepeat { every: RepeatEvery; count: number; timeZone: string }

function validZone(timeZone: unknown): string {
  if (typeof timeZone !== "string" || !timeZone || timeZone.length > 64) return "UTC";
  try { new Intl.DateTimeFormat("en-US", { timeZone }); return timeZone; } catch { return "UTC"; }
}

/** `repeat` on a booking: absent means one slot; anything malformed is refused, never guessed. */
export function parseRepeat(body: unknown): { ok: true; value: SlotRepeat | null } | { ok: false; error: "slot_repeat_invalid" } {
  const b = body && typeof body === "object" ? body as Record<string, unknown> : {};
  if (b.repeat === undefined || b.repeat === null) return { ok: true, value: null };
  const r = b.repeat && typeof b.repeat === "object" ? b.repeat as Record<string, unknown> : null;
  if (!r || typeof r.every !== "string" || !(REPEAT_EVERY as readonly string[]).includes(r.every)) return { ok: false, error: "slot_repeat_invalid" };
  if (typeof r.count !== "number" || !Number.isInteger(r.count) || r.count < SERIES_MIN || r.count > SERIES_MAX) return { ok: false, error: "slot_repeat_invalid" };
  return { ok: true, value: { every: r.every as RepeatEvery, count: r.count, timeZone: validZone(r.timeZone) } };
}

interface Wall { y: number; mo: number; d: number; h: number; mi: number }

function wallClock(ms: number, timeZone: string): Wall {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(new Date(ms));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { y: n("year"), mo: n("month"), d: n("day"), h: n("hour"), mi: n("minute") };
}

/** The instant a wall-clock time falls on in a zone (a time skipped by the clocks lands just after the gap). */
function instantOf(w: Wall, timeZone: string): number {
  const target = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const seen = wallClock(guess, timeZone);
    const diff = Date.UTC(seen.y, seen.mo - 1, seen.d, seen.h, seen.mi) - target;
    if (diff === 0) break;
    guess -= diff;
  }
  return guess;
}

export interface Occurrence { startsAt: Date; endsAt: Date }

/**
 * The slots of a series, the first one included: the same wall-clock time of day in the booker's time
 * zone, stepping a day, a weekday (Saturday and Sunday skipped), a week or two weeks. Seconds of the
 * first start are kept. Occurrences past the booking horizon are left out and counted in `beyond`.
 */
export function seriesOccurrences(input: { startsAt: Date; endsAt: Date; repeat: SlotRepeat; now: Date }): { occurrences: Occurrence[]; beyond: number } {
  const { startsAt, endsAt, repeat, now } = input;
  const length = endsAt.getTime() - startsAt.getTime();
  const first = wallClock(startsAt.getTime(), repeat.timeZone);
  const seconds = startsAt.getTime() % MINUTE;
  const horizon = now.getTime() + BOOK_AHEAD_DAYS * DAY;
  const stepDays = repeat.every === "week" ? 7 : repeat.every === "two_weeks" ? 14 : 1;
  const occurrences: Occurrence[] = [{ startsAt, endsAt }];
  let beyond = 0;
  let day = 0;
  // 26 weekday steps span at most 37 days; the loop bound only guards against a bad zone.
  for (let guard = 0; occurrences.length + beyond < repeat.count && guard < 400; guard++) {
    day += stepDays;
    // Date.UTC normalises a day past the end of the month.
    const date = new Date(Date.UTC(first.y, first.mo - 1, first.d + day));
    if (repeat.every === "weekday" && (date.getUTCDay() === 0 || date.getUTCDay() === 6)) continue;
    const start = instantOf({ y: date.getUTCFullYear(), mo: date.getUTCMonth() + 1, d: date.getUTCDate(), h: first.h, mi: first.mi }, repeat.timeZone) + seconds;
    if (start > horizon) { beyond++; continue; }
    occurrences.push({ startsAt: new Date(start), endsAt: new Date(start + length) });
  }
  return { occurrences, beyond };
}

/** "8 slots booked, every week until 2 Feb." style summary of what a series booking did. */
export function seriesSummary(input: { every: RepeatEvery; booked: number; skipped: number; beyond: number }): string {
  const made = `${input.booked} slot${input.booked === 1 ? "" : "s"} booked, ${REPEAT_LABEL[input.every].toLowerCase()}.`;
  const skipped = input.skipped ? ` ${input.skipped} left out because the environment is closed or frozen then${input.skipped === 1 ? "" : ", or another slot is there"}.` : "";
  const beyond = input.beyond ? ` ${input.beyond} more would fall past the ${BOOK_AHEAD_DAYS}-day booking limit.` : "";
  return `${made}${skipped}${beyond}`;
}

/* ── Changing a booked slot ───────────────────────────────────────── */

export type SlotChangeError = SlotInputError | "slot_already_started" | "slot_change_empty";
export interface SlotChange { value: SlotInput; changed: string[]; started: boolean }

const has = (b: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(b, k) && b[k] !== undefined;

/**
 * A change to a booked slot that hasn't ended: any of title, repository, ref, note, start and end. What
 * isn't sent stays. Once a slot has started its start is history and can't move, but its end can (run
 * longer, or shorter down to now). The same limits as booking apply to the result.
 */
export function parseSlotChange(body: unknown, slot: CalendarSlot, now: Date): { ok: true; value: SlotChange } | { ok: false; error: SlotChangeError } {
  const b = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const startMs = Date.parse(slot.startsAt);
  const started = startMs <= now.getTime();
  if (started && has(b, "startsAt") && (typeof b.startsAt !== "string" || Date.parse(b.startsAt) !== startMs)) return { ok: false, error: "slot_already_started" };
  const merged: Record<string, unknown> = {
    environmentId: slot.environmentId,
    title: has(b, "title") ? b.title : slot.title,
    repositoryFullName: has(b, "repositoryFullName") ? b.repositoryFullName ?? "" : slot.repositoryFullName ?? "",
    ref: has(b, "ref") ? b.ref ?? "" : slot.ref ?? "",
    note: has(b, "note") ? b.note ?? "" : slot.note ?? "",
    startsAt: !started && has(b, "startsAt") ? b.startsAt : slot.startsAt,
    endsAt: has(b, "endsAt") ? b.endsAt : slot.endsAt,
  };
  // `minutes` (pipelines) is the new length from the slot's start, when no end is sent.
  if (!has(b, "endsAt") && has(b, "minutes")) {
    const from = typeof merged.startsAt === "string" ? Date.parse(merged.startsAt) : NaN;
    if (typeof b.minutes !== "number" || !Number.isInteger(b.minutes) || !Number.isFinite(from)) return { ok: false, error: "slot_time_invalid" };
    merged.endsAt = new Date(from + b.minutes * MINUTE).toISOString();
  }
  // Without a new end, a moved start keeps the slot's length.
  else if (!has(b, "endsAt") && merged.startsAt !== slot.startsAt && typeof merged.startsAt === "string" && Number.isFinite(Date.parse(merged.startsAt))) {
    merged.endsAt = new Date(Date.parse(merged.startsAt) + (Date.parse(slot.endsAt) - startMs)).toISOString();
  }
  // A started slot is measured from its own start, so "in the past" is judged on its end instead.
  const parsed = parseSlotInput(merged, started ? new Date(startMs) : now);
  if (!parsed.ok) return parsed;
  const v = parsed.value;
  if (v.endsAt.getTime() <= now.getTime()) return { ok: false, error: "slot_in_past" };
  const changed: string[] = [];
  if (v.title !== slot.title) changed.push("title");
  if ((v.repositoryFullName ?? null) !== (slot.repositoryFullName ?? null)) changed.push("repository");
  if ((v.ref ?? null) !== (slot.ref ?? null)) changed.push("ref");
  if ((v.note ?? null) !== (slot.note ?? null)) changed.push("note");
  if (v.startsAt.getTime() !== startMs) changed.push("start");
  if (v.endsAt.getTime() !== Date.parse(slot.endsAt)) changed.push("end");
  if (changed.length === 0) return { ok: false, error: "slot_change_empty" };
  return { ok: true, value: { value: v, changed, started } };
}

/** Whether the time of a slot moved (so the gate and overlaps must be checked again). */
export const timeChanged = (changed: readonly string[]) => changed.includes("start") || changed.includes("end");

/** What a person can do with a slot right now, for the buttons on its row. */
export function slotActions(slot: CalendarSlot, viewer: { userId: string; canManage: boolean }, now: Date): { change: boolean; handOver: boolean; free: boolean; cancel: boolean; cancelSeries: boolean } {
  const none = { change: false, handOver: false, free: false, cancel: false, cancelSeries: false };
  if (slot.status !== "booked" || Date.parse(slot.endsAt) <= now.getTime()) return none;
  const own = Boolean(slot.bookedByUserId) && slot.bookedByUserId === viewer.userId;
  if (!own && !viewer.canManage) return none;
  const open = Date.parse(slot.startsAt) <= now.getTime();
  return { change: true, handOver: true, free: open, cancel: !open, cancelSeries: Boolean(slot.seriesId) };
}
