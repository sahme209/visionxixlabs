/** Deploy calendar round 6: repeating slots and changes to a booked slot (pure rules). */
import { describe, expect, it } from "vitest";
import type { CalendarSlot } from "../calendarKernel";
import { parseRepeat, parseSlotChange, seriesOccurrences, seriesSummary, slotActions, timeChanged } from "../slotSeries";

const NOW = new Date("2026-12-12T10:00:00Z");
const slot = (over: Partial<CalendarSlot> = {}): CalendarSlot => ({ id: "s1", environmentId: "env_prod", title: "ledger v9", repositoryFullName: "acme/ledger", ref: null, note: null, startsAt: "2026-12-15T14:00:00.000Z", endsAt: "2026-12-15T14:30:00.000Z", bookedBy: "Dana Park", bookedByUserId: "u1", status: "booked", createdAt: "2026-12-12T09:00:00.000Z", ...over });
const starts = (r: ReturnType<typeof seriesOccurrences>) => r.occurrences.map((o) => o.startsAt.toISOString());

describe("parseRepeat", () => {
  it("means one slot when absent and refuses anything malformed", () => {
    expect(parseRepeat({})).toEqual({ ok: true, value: null });
    expect(parseRepeat({ repeat: null })).toEqual({ ok: true, value: null });
    for (const repeat of ["week", {}, { every: "month", count: 4 }, { every: "week", count: 1 }, { every: "week", count: 27 }, { every: "week", count: 2.5 }, { every: "week", count: "4" }]) {
      expect(parseRepeat({ repeat })).toEqual({ ok: false, error: "slot_repeat_invalid" });
    }
  });
  it("keeps a known time zone and falls back to UTC for an unknown one", () => {
    expect(parseRepeat({ repeat: { every: "week", count: 8, timeZone: "America/New_York" } })).toEqual({ ok: true, value: { every: "week", count: 8, timeZone: "America/New_York" } });
    expect(parseRepeat({ repeat: { every: "day", count: 2, timeZone: "Mars/Olympus" } })).toMatchObject({ value: { timeZone: "UTC" } });
    expect(parseRepeat({ repeat: { every: "day", count: 2 } })).toMatchObject({ value: { timeZone: "UTC" } });
  });
});

describe("seriesOccurrences", () => {
  const at = (iso: string, minutes = 30) => ({ startsAt: new Date(iso), endsAt: new Date(Date.parse(iso) + minutes * 60_000) });
  it("steps a week and two weeks, the first slot included, each the same length", () => {
    const weekly = seriesOccurrences({ ...at("2026-12-15T14:00:00Z"), repeat: { every: "week", count: 3, timeZone: "UTC" }, now: NOW });
    expect(starts(weekly)).toEqual(["2026-12-15T14:00:00.000Z", "2026-12-22T14:00:00.000Z", "2026-12-29T14:00:00.000Z"]);
    expect(weekly.occurrences.every((o) => o.endsAt.getTime() - o.startsAt.getTime() === 30 * 60_000)).toBe(true);
    expect(starts(seriesOccurrences({ ...at("2026-12-15T14:00:00Z"), repeat: { every: "two_weeks", count: 3, timeZone: "UTC" }, now: NOW }))).toEqual(["2026-12-15T14:00:00.000Z", "2026-12-29T14:00:00.000Z", "2027-01-12T14:00:00.000Z"]);
  });
  it("skips Saturday and Sunday for every weekday, and crosses a month end for every day", () => {
    // 17 December 2026 is a Thursday.
    expect(starts(seriesOccurrences({ ...at("2026-12-17T09:00:00Z"), repeat: { every: "weekday", count: 4, timeZone: "UTC" }, now: NOW }))).toEqual(["2026-12-17T09:00:00.000Z", "2026-12-18T09:00:00.000Z", "2026-12-21T09:00:00.000Z", "2026-12-22T09:00:00.000Z"]);
    expect(starts(seriesOccurrences({ ...at("2026-12-30T09:00:00Z"), repeat: { every: "day", count: 4, timeZone: "UTC" }, now: NOW }))).toEqual(["2026-12-30T09:00:00.000Z", "2026-12-31T09:00:00.000Z", "2027-01-01T09:00:00.000Z", "2027-01-02T09:00:00.000Z"]);
  });
  it("keeps the wall-clock time in the booker's zone when the clocks change", () => {
    // New York leaves daylight time on 1 November 2026: 14:00 local is 18:00Z before and 19:00Z after.
    const r = seriesOccurrences({ ...at("2026-10-27T18:00:00Z"), repeat: { every: "week", count: 3, timeZone: "America/New_York" }, now: new Date("2026-10-20T00:00:00Z") });
    expect(starts(r)).toEqual(["2026-10-27T18:00:00.000Z", "2026-11-03T19:00:00.000Z", "2026-11-10T19:00:00.000Z"]);
    // The weekday is the booker's, not UTC's: Friday 22:00 in New York is Saturday in UTC and still counts.
    const fri = seriesOccurrences({ ...at("2026-12-19T03:00:00Z"), repeat: { every: "weekday", count: 2, timeZone: "America/New_York" }, now: NOW });
    expect(starts(fri)).toEqual(["2026-12-19T03:00:00.000Z", "2026-12-22T03:00:00.000Z"]);
  });
  it("leaves out and counts the slots past the 90-day booking limit", () => {
    const r = seriesOccurrences({ ...at("2026-12-15T14:00:00Z"), repeat: { every: "two_weeks", count: 10, timeZone: "UTC" }, now: NOW });
    expect(r.occurrences.length + r.beyond).toBe(10);
    expect(r.beyond).toBe(3);
    expect(r.occurrences.every((o) => o.startsAt.getTime() <= NOW.getTime() + 90 * 86_400_000)).toBe(true);
  });
  it("says what a series booking did in one line", () => {
    expect(seriesSummary({ every: "week", booked: 8, skipped: 0, beyond: 0 })).toBe("8 slots booked, every week.");
    expect(seriesSummary({ every: "weekday", booked: 4, skipped: 1, beyond: 2 })).toBe("4 slots booked, every weekday. 1 left out because the environment is closed or frozen then. 2 more would fall past the 90-day booking limit.");
  });
});

describe("parseSlotChange", () => {
  it("changes only what is sent and names what changed", () => {
    const r = parseSlotChange({ title: "ledger v10", note: "migration first" }, slot(), NOW);
    expect(r).toMatchObject({ ok: true, value: { changed: ["title", "note"], started: false, value: { title: "ledger v10", repositoryFullName: "acme/ledger", note: "migration first" } } });
    if (r.ok) expect(timeChanged(r.value.changed)).toBe(false);
  });
  it("moves a slot that hasn't started and clears a field sent as null", () => {
    const r = parseSlotChange({ startsAt: "2026-12-15T15:00:00Z", endsAt: "2026-12-15T16:00:00Z", repositoryFullName: null }, slot(), NOW);
    expect(r).toMatchObject({ ok: true, value: { changed: ["repository", "start", "end"] } });
    if (r.ok) { expect(r.value.value.repositoryFullName).toBeNull(); expect(timeChanged(r.value.changed)).toBe(true); }
  });
  it("applies the booking limits to the result", () => {
    expect(parseSlotChange({ startsAt: "2026-12-12T09:00:00Z", endsAt: "2026-12-12T09:30:00Z" }, slot(), NOW)).toEqual({ ok: false, error: "slot_in_past" });
    expect(parseSlotChange({ endsAt: "2026-12-15T14:02:00Z" }, slot(), NOW)).toEqual({ ok: false, error: "slot_too_short" });
    expect(parseSlotChange({ endsAt: "2026-12-16T14:00:00Z" }, slot(), NOW)).toEqual({ ok: false, error: "slot_too_long" });
    expect(parseSlotChange({ title: " " }, slot(), NOW)).toEqual({ ok: false, error: "slot_title_required" });
    expect(parseSlotChange({ repositoryFullName: "not a repo" }, slot(), NOW)).toEqual({ ok: false, error: "slot_repository_invalid" });
    expect(parseSlotChange({ title: "ledger v9" }, slot(), NOW)).toEqual({ ok: false, error: "slot_change_empty" });
  });
  it("takes a new length in minutes, and keeps the length when only the start moves", () => {
    const longer = parseSlotChange({ minutes: 60 }, slot(), NOW);
    expect(longer).toMatchObject({ ok: true, value: { changed: ["end"] } });
    if (longer.ok) expect(longer.value.value.endsAt.toISOString()).toBe("2026-12-15T15:00:00.000Z");
    const moved = parseSlotChange({ startsAt: "2026-12-16T09:00:00Z" }, slot(), NOW);
    if (!moved.ok) throw new Error("expected a change");
    expect(moved.value.value.endsAt.toISOString()).toBe("2026-12-16T09:30:00.000Z");
    expect(parseSlotChange({ minutes: "60" }, slot(), NOW)).toEqual({ ok: false, error: "slot_time_invalid" });
    expect(parseSlotChange({ minutes: 2 }, slot(), NOW)).toEqual({ ok: false, error: "slot_too_short" });
  });
  it("keeps the start of a slot that has started, but lets its end move", () => {
    const open = slot({ startsAt: "2026-12-12T09:45:00.000Z", endsAt: "2026-12-12T10:15:00.000Z" });
    expect(parseSlotChange({ startsAt: "2026-12-12T11:00:00Z" }, open, NOW)).toEqual({ ok: false, error: "slot_already_started" });
    expect(parseSlotChange({ startsAt: "2026-12-12T09:45:00.000Z", endsAt: "2026-12-12T11:00:00Z" }, open, NOW)).toMatchObject({ ok: true, value: { changed: ["end"], started: true } });
    expect(parseSlotChange({ endsAt: "2026-12-12T09:55:00Z" }, open, NOW)).toEqual({ ok: false, error: "slot_in_past" });
  });
});

describe("slotActions", () => {
  const me = { userId: "u1", canManage: false };
  it("offers nothing on someone else's slot, a cancelled slot or one that is over", () => {
    const none = { change: false, handOver: false, free: false, cancel: false, cancelSeries: false };
    expect(slotActions(slot(), { userId: "u2", canManage: false }, NOW)).toEqual(none);
    expect(slotActions(slot({ status: "cancelled" }), me, NOW)).toEqual(none);
    expect(slotActions(slot({ startsAt: "2026-12-12T09:00:00.000Z", endsAt: "2026-12-12T09:30:00.000Z" }), me, NOW)).toEqual(none);
  });
  it("offers cancel before a slot opens and end-now once it is open; owners and admins act on anyone's", () => {
    expect(slotActions(slot(), me, NOW)).toEqual({ change: true, handOver: true, free: false, cancel: true, cancelSeries: false });
    expect(slotActions(slot({ startsAt: "2026-12-12T09:45:00.000Z", endsAt: "2026-12-12T10:15:00.000Z", seriesId: "ser_1" }), me, NOW)).toEqual({ change: true, handOver: true, free: true, cancel: false, cancelSeries: true });
    expect(slotActions(slot(), { userId: "u2", canManage: true }, NOW).change).toBe(true);
  });
});
