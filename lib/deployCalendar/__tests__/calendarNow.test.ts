import { describe, expect, it } from "vitest";
import { checkSlot, dayAndTime, suggestOpenings, DEFAULT_CALENDAR_POLICY, type CalendarEnvironment, type CalendarSlot } from "../calendarKernel";
import { calendarNow, slotLineFor, NOW_LIMIT } from "../calendarNow";

// Wednesday 2026-12-09 10:00 UTC. Production: Mon–Thu 09:00–17:00 UTC, frozen Thu 10 Dec 12:00 to Fri 00:00.
const NOW = new Date("2026-12-09T10:00:00Z");
const WINDOW = { weekdays: ["Mon", "Tue", "Wed", "Thu"], utcWindows: [{ start: "09:00", end: "17:00" }], freezes: [{ startUtc: "2026-12-10T12:00:00Z", endUtc: "2026-12-11T00:00:00Z", reason: "Quarter end" }] };
const PROD: CalendarEnvironment = { id: "env_prod", name: "Production", changeWindowRuleJson: WINDOW };
const STAGING: CalendarEnvironment = { id: "env_stg", name: "Staging", changeWindowRuleJson: null };
const slot = (over: Partial<CalendarSlot>): CalendarSlot => ({ id: "s1", environmentId: "env_prod", title: "card-portal v3.2", startsAt: "2026-12-09T13:00:00Z", endsAt: "2026-12-09T14:00:00Z", bookedBy: "Dana Park", bookedByUserId: "u1", status: "booked", createdAt: "2026-12-08T09:00:00Z", ...over });
const base = { environments: [PROD, STAGING], policy: DEFAULT_CALENDAR_POLICY, deploys: [], now: NOW, timeZone: "UTC" };

describe("suggested openings", () => {
  it("offers only times the booking itself would call clear, spread out", () => {
    const slots = [slot({ startsAt: "2026-12-09T10:00:00Z", endsAt: "2026-12-09T11:30:00Z" })];
    const out = suggestOpenings({ environment: PROD, minutes: 60, from: NOW, slots, policy: DEFAULT_CALENDAR_POLICY });
    expect(out.length).toBe(4);
    expect(out[0].startsAt).toBe("2026-12-09T11:30:00.000Z");
    for (const o of out) expect(checkSlot({ environment: PROD, startsAt: new Date(o.startsAt), endsAt: new Date(o.endsAt), slots, policy: DEFAULT_CALENDAR_POLICY }).verdict).toBe("clear");
    for (let i = 1; i < out.length; i++) expect(Date.parse(out[i].startsAt) - Date.parse(out[i - 1].startsAt)).toBeGreaterThanOrEqual(3 * 3_600_000);
  });
  it("skips the freeze and the closed weekend", () => {
    const out = suggestOpenings({ environment: PROD, minutes: 60, from: new Date("2026-12-10T11:00:00Z"), slots: [], policy: DEFAULT_CALENDAR_POLICY, limit: 2 });
    expect(out.map((o) => o.startsAt)).toEqual(["2026-12-14T09:00:00.000Z", "2026-12-14T12:00:00.000Z"]);
  });
  it("offers nothing when the rule can't be read", () => {
    expect(suggestOpenings({ environment: { ...PROD, changeWindowRuleJson: { weekdays: "garbage" } }, minutes: 30, from: NOW, slots: [], policy: DEFAULT_CALENDAR_POLICY })).toEqual([]);
  });
  it("names today and tomorrow", () => {
    expect(dayAndTime("2026-12-09T15:00:00Z", NOW, "UTC")).toBe("Today 15:00");
    expect(dayAndTime("2026-12-10T09:30:00Z", NOW, "UTC")).toBe("Tomorrow 09:30");
  });
});

describe("right now", () => {
  it("puts my slot the gate would now refuse first, with a move action", () => {
    const items = calendarNow({ ...base, meId: "u1", slots: [slot({ id: "late", startsAt: "2026-12-10T13:00:00Z", endsAt: "2026-12-10T14:00:00Z" }), slot({ id: "open", bookedByUserId: "u2", bookedBy: "Sam", startsAt: "2026-12-09T09:30:00Z", endsAt: "2026-12-09T11:00:00Z" })] });
    expect(items[0]).toMatchObject({ tone: "failed", slotId: "late", action: "move", mine: true });
    expect(items[0].text).toContain("Quarter end");
    expect(items.find((i) => i.slotId === "open")).toMatchObject({ tone: "running", text: "Sam has Production booked for card-portal v3.2 until 11:00." });
  });
  it("tells me my slot is open with a deploy action, and how long is left", () => {
    const [item] = calendarNow({ ...base, meId: "u1", slots: [slot({ startsAt: "2026-12-09T09:30:00Z", endsAt: "2026-12-09T10:45:00Z" })] });
    expect(item).toMatchObject({ tone: "running", action: "deploy" });
    expect(item.text).toBe("Your slot for card-portal v3.2 on Production is open for 45 min more, until 10:45.");
  });
  it("tells me when my slot ended without a deploy, and when it counts as didn't happen", () => {
    const [item] = calendarNow({ ...base, meId: "u1", slots: [slot({ startsAt: "2026-12-09T09:00:00Z", endsAt: "2026-12-09T09:30:00Z" })] });
    expect(item).toMatchObject({ tone: "attention", action: "deploy" });
    expect(item.text).toContain("ended 30 min ago");
    expect(item.text).toContain("next 1 h 30 min");
  });
  it("hides other people's missed slots and a slot already deployed", () => {
    const items = calendarNow({ ...base, meId: "u9", deploys: [{ id: "d1", environmentId: "env_prod", at: "2026-12-09T09:50:00Z", startedAt: "2026-12-09T09:40:00Z" }], slots: [slot({ id: "theirs", startsAt: "2026-12-09T06:00:00Z", endsAt: "2026-12-09T06:30:00Z" }), slot({ id: "done", startsAt: "2026-12-09T09:30:00Z", endsAt: "2026-12-09T10:30:00Z" })] });
    expect(items.filter((i) => i.slotId)).toEqual([]);
  });
  it("shows a slot starting soon and a freeze coming in the next day", () => {
    const items = calendarNow({ ...base, now: new Date("2026-12-10T10:00:00Z"), meId: "u2", slots: [slot({ startsAt: "2026-12-10T11:00:00Z", endsAt: "2026-12-10T11:30:00Z" })] });
    expect(items.map((i) => i.text)).toEqual([
      "Dana Park has Production booked from 11:00 for card-portal v3.2, in 1 h.",
      "Production freezes in 2 h, at 12:00: Quarter end.",
    ]);
  });
  it("says when an environment is frozen now", () => {
    const items = calendarNow({ ...base, now: new Date("2026-12-10T20:00:00Z"), meId: "u1", slots: [] });
    expect(items).toEqual([expect.objectContaining({ tone: "attention", text: "Production is frozen for 4 h more, until 00:00: Quarter end." })]);
  });
  it("gives a freeze's exact start, not a rounded one", () => {
    const env = { id: "env_x", name: "Payments", changeWindowRuleJson: { freezes: [{ startUtc: "2026-12-09T12:07:00Z", endUtc: "2026-12-09T13:00:00Z", reason: "Card network maintenance" }] } };
    const items = calendarNow({ ...base, environments: [env], meId: "u1", slots: [] });
    expect(items[0].text).toBe("Payments freezes in 2 h 7 min, at 12:07: Card network maintenance.");
  });
  it("keeps to a few lines", () => {
    const many = Array.from({ length: 9 }, (_, i) => slot({ id: `s${i}`, environmentId: "env_stg", startsAt: "2026-12-09T10:30:00Z", endsAt: "2026-12-09T11:00:00Z" }));
    expect(calendarNow({ ...base, meId: "u9", slots: many }).length).toBe(NOW_LIMIT);
  });
});

describe("the deploy screen's line", () => {
  const slots = [slot({ startsAt: "2026-12-09T09:50:00Z", endsAt: "2026-12-09T10:30:00Z" })];
  it("tells the holder the deploy counts for their slot", () => {
    expect(slotLineFor({ environmentId: "env_prod", slots, meId: "u1", now: NOW, timeZone: "UTC" })).toMatchObject({ tone: "running" });
  });
  it("tells someone else who holds it, without refusing", () => {
    const line = slotLineFor({ environmentId: "env_prod", slots, meId: "u2", now: NOW, timeZone: "UTC" });
    expect(line?.tone).toBe("attention");
    expect(line?.text).toContain("Dana Park has this environment booked for card-portal v3.2 until 10:30");
    expect(line?.text).toContain("You can still deploy");
  });
  it("names the next slot within two hours, else nothing", () => {
    const later = [slot({ startsAt: "2026-12-09T11:30:00Z", endsAt: "2026-12-09T12:00:00Z" })];
    expect(slotLineFor({ environmentId: "env_prod", slots: later, meId: "u2", now: NOW, timeZone: "UTC" })?.text).toBe("Dana Park's slot for card-portal v3.2 starts at 11:30, in 1 h 30 min.");
    expect(slotLineFor({ environmentId: "env_stg", slots: later, meId: "u2", now: NOW, timeZone: "UTC" })).toBeNull();
  });
  it("with a booked slot required, says the deploy needs your own slot and offers to book one", () => {
    const other = slotLineFor({ environmentId: "env_prod", slots, meId: "u2", now: NOW, timeZone: "UTC", required: true });
    expect(other).toEqual({ tone: "failed", action: "book", text: "This environment takes deploys only in your own booked slot, and Dana Park has it until 10:30. Book your own time to deploy." });
    expect(slotLineFor({ environmentId: "env_stg", slots: [], meId: "u2", now: NOW, timeZone: "UTC", required: true })).toMatchObject({ tone: "failed", action: "book" });
  });
  it("with a booked slot required, tells you when yours opens and lets your open slot through", () => {
    const later = [slot({ startsAt: "2026-12-09T13:00:00Z", endsAt: "2026-12-09T14:00:00Z" })];
    expect(slotLineFor({ environmentId: "env_prod", slots: later, meId: "u1", now: NOW, timeZone: "UTC", required: true })).toEqual({ tone: "attention", text: "This environment takes deploys only in your own booked slot. Yours for card-portal v3.2 opens at 12:45, 15 minutes before it starts." });
    expect(slotLineFor({ environmentId: "env_prod", slots, meId: "u1", now: NOW, timeZone: "UTC", required: true })).toMatchObject({ tone: "running" });
  });
});
