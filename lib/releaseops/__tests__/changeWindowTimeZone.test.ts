import { describe, expect, it } from "vitest";
import { evaluateChangeWindow, formToRule, freezesBetween, parseChangeWindowRule, ruleToForm } from "../environmentChangeWindow";

const rule = (json: unknown) => parseChangeWindowRule(json);
const at = (iso: string) => new Date(iso);

describe("change windows in a time zone", () => {
  const ny = rule({ timeZone: "America/New_York", weekdays: ["Tue", "Thu"], utcWindows: [{ start: "07:00", end: "11:00" }] });
  it("uses wall-clock time, including across daylight saving", () => {
    // Tue 2026-11-03 (EST, UTC-5): 07:00 local = 12:00Z
    expect(evaluateChangeWindow(ny, at("2026-11-03T11:59:00Z")).open).toBe(false);
    expect(evaluateChangeWindow(ny, at("2026-11-03T12:00:00Z")).open).toBe(true);
    expect(evaluateChangeWindow(ny, at("2026-11-03T15:59:00Z")).open).toBe(true);
    // Tue 2026-07-07 (EDT, UTC-4): 07:00 local = 11:00Z
    expect(evaluateChangeWindow(ny, at("2026-07-07T11:00:00Z")).open).toBe(true);
    expect(evaluateChangeWindow(ny, at("2026-07-07T10:59:00Z")).open).toBe(false);
  });
  it("reports the next opening in UTC", () => {
    const d = evaluateChangeWindow(ny, at("2026-11-04T12:00:00Z")); // Wednesday
    expect(d).toMatchObject({ open: false, reason: "outside_window", nextOpen: { startUtc: "2026-11-05T12:00:00.000Z", endUtc: "2026-11-05T16:00:00.000Z" } });
  });
  it("uses the local weekday, not the UTC one", () => {
    // 2026-11-04T02:00Z is Tuesday 21:00 in New York: a Tue 20:00-23:00 window is open
    const evening = rule({ timeZone: "America/New_York", weekdays: ["Tue"], utcWindows: [{ start: "20:00", end: "23:00" }] });
    expect(evaluateChangeWindow(evening, at("2026-11-04T02:00:00Z")).open).toBe(true);
  });
  it("refuses unknown time zones", () => {
    expect(rule({ timeZone: "Mars/Olympus", utcWindows: [{ start: "07:00", end: "11:00" }] }).kind).toBe("unreadable");
    expect(rule({ timeZone: "../etc", utcWindows: [{ start: "07:00", end: "11:00" }] }).kind).toBe("unreadable");
  });
});

describe("recurring freezes", () => {
  const fridays = rule({ timeZone: "Europe/London", recurringFreezes: [{ weekdays: ["Fri"], start: "16:00", end: "09:00", reason: "No weekend deploys" }] });
  it("blocks every week, crossing midnight, in local time", () => {
    // Fri 2026-12-04 16:00 London (GMT) → Sat 09:00
    expect(evaluateChangeWindow(fridays, at("2026-12-04T15:59:00Z")).open).toBe(true);
    const d = evaluateChangeWindow(fridays, at("2026-12-04T20:00:00Z"));
    expect(d).toMatchObject({ open: false, reason: "freeze", freezeReason: "No weekend deploys", freezeEndsAt: "2026-12-05T09:00:00.000Z" });
    expect(evaluateChangeWindow(fridays, at("2026-12-11T17:00:00Z")).open).toBe(false);
    // Summer (BST, UTC+1): 16:00 local = 15:00Z
    expect(evaluateChangeWindow(fridays, at("2026-07-03T15:30:00Z")).open).toBe(false);
  });
  it("lists concrete freezes for a calendar", () => {
    const list = freezesBetween((fridays as { kind: "rule"; rule: never }).rule, Date.parse("2026-12-01T00:00:00Z"), 14);
    expect(list.map((f) => f.startUtc)).toEqual(["2026-12-04T16:00:00.000Z", "2026-12-11T16:00:00.000Z"]);
  });
  it("needs weekdays, times and a reason", () => {
    expect(rule({ recurringFreezes: [{ weekdays: ["Fri"], start: "16:00", end: "16:00", reason: "x" }] }).kind).toBe("unreadable");
    expect(rule({ recurringFreezes: [{ weekdays: [], start: "16:00", end: "18:00", reason: "x" }] }).kind).toBe("unreadable");
  });
});

describe("text form", () => {
  it("round-trips the time zone and recurring freezes", () => {
    const parsed = formToRule({ weekdays: ["Tue", "Thu"], windowsText: "07:00-11:00", freezesText: "", timeZone: "America/Chicago", recurringText: "Fri 16:00-23:59: No Friday deploys" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.rule).toMatchObject({ timeZone: "America/Chicago", recurringFreezes: [{ weekdays: ["Fri"], start: "16:00", end: "24:00", reason: "No Friday deploys" }] });
    // A 23:59 end means the end of the day, so it is stored as 24:00 (no open minute before midnight).
    expect(ruleToForm(parsed.rule)).toMatchObject({ timeZone: "America/Chicago", recurringText: "Fri 16:00-24:00: No Friday deploys" });
  });
});

describe("freezes keep the zone and weekly freezes", () => {
  it("starting and ending a freeze preserve timeZone and recurringFreezes", async () => {
    const { addFreeze, endFreezeEarly, upcomingFreezes } = await import("../deploymentFreeze");
    const stored = { timeZone: "America/New_York", weekdays: ["Tue"], utcWindows: [{ start: "07:00", end: "11:00" }], recurringFreezes: [{ weekdays: ["Fri"], start: "16:00", end: "23:59", reason: "No Friday deploys" }] };
    const now = new Date("2026-12-01T12:00:00Z");
    const added = addFreeze(stored, { startUtc: "2026-12-01T12:00:00Z", endUtc: "2026-12-02T12:00:00Z", reason: "Incident" }, now);
    expect(added.ok && added.rule).toMatchObject({ timeZone: "America/New_York", recurringFreezes: [{ reason: "No Friday deploys" }] });
    const ended = endFreezeEarly(added.ok ? added.rule : null, "Incident", new Date("2026-12-01T13:00:00Z"));
    expect(ended.ok && ended.rule).toMatchObject({ timeZone: "America/New_York", recurringFreezes: [{ reason: "No Friday deploys" }] });
    const cal = upcomingFreezes([{ id: "e", name: "Prod", tier: "prod", changeWindowRuleJson: added.ok ? added.rule : null }], now, 7);
    expect(cal.map((c) => [c.reason, c.weekly])).toEqual([["Incident", false], ["No Friday deploys", true]]);
  });
});

describe("customer round 16: weekly freezes stay in force until ended on purpose", () => {
  const stored = { timeZone: "Europe/London", recurringFreezes: [{ weekdays: ["Mon"], start: "17:00", end: "24:00", reason: "Monday batch" }] };
  const now = new Date("2026-12-07T18:00:00Z"); // Monday 18:00 London
  it("refuses edits that would lift it: removing it, the whole rule, or changing the time zone", async () => {
    const { activeFreezesRemoved } = await import("../environmentChangeWindow");
    expect(evaluateChangeWindow(parseChangeWindowRule(stored), now)).toMatchObject({ open: false, reason: "freeze" });
    expect(activeFreezesRemoved(stored, null, now)).toHaveLength(1);
    expect(activeFreezesRemoved(stored, { weekdays: ["Mon"], utcWindows: [], freezes: [], timeZone: "America/Los_Angeles", recurringFreezes: stored.recurringFreezes as never }, now)).toHaveLength(1);
    expect(activeFreezesRemoved(stored, { weekdays: ["Mon"], utcWindows: [{ start: "09:00", end: "10:00" }], freezes: [], timeZone: "Europe/London", recurringFreezes: stored.recurringFreezes as never }, now)).toHaveLength(0);
  });
  it("can be ended for this week from the freeze controls, and comes back next week", async () => {
    const { endFreezeEarly } = await import("../deploymentFreeze");
    const ended = endFreezeEarly(stored, "Monday batch", now);
    expect(ended).toMatchObject({ ok: true, ended: 1 });
    const rule = ended.ok ? ended.rule : null;
    expect(evaluateChangeWindow(parseChangeWindowRule(rule), new Date("2026-12-07T18:30:00Z")).open).toBe(true);
    expect(evaluateChangeWindow(parseChangeWindowRule(rule), new Date("2026-12-14T18:30:00Z"))).toMatchObject({ open: false, reason: "freeze" });
  });
  it("lets a freeze run to 24:00 so a whole day is covered", () => {
    const sat = parseChangeWindowRule({ recurringFreezes: [{ weekdays: ["Sat", "Sun"], start: "00:00", end: "24:00", reason: "Weekend" }] });
    expect(evaluateChangeWindow(sat, new Date("2026-12-05T23:59:30Z")).open).toBe(false);
    expect(evaluateChangeWindow(sat, new Date("2026-12-06T23:59:30Z")).open).toBe(false);
    expect(evaluateChangeWindow(sat, new Date("2026-12-07T00:00:30Z")).open).toBe(true);
  });
});
