import { describe, expect, it } from "vitest";
import { changeWindowLoosenings, type ChangeWindowRule } from "../environmentChangeWindow";

const base: ChangeWindowRule = { weekdays: ["Mon", "Tue"], utcWindows: [{ start: "13:00", end: "21:00" }], freezes: [{ startUtc: "2026-12-20T00:00:00.000Z", endUtc: "2027-01-02T00:00:00.000Z", reason: "Holidays" }], recurringFreezes: [{ weekdays: ["Fri"], start: "12:00", end: "23:59", reason: "Fridays" }] };

describe("changeWindowLoosenings (customer round 18)", () => {
  it("is empty for no change, a new rule or a tighter rule", () => {
    expect(changeWindowLoosenings(base, base)).toEqual([]);
    expect(changeWindowLoosenings(null, base)).toEqual([]);
    expect(changeWindowLoosenings(base, { ...base, weekdays: ["Mon"], utcWindows: [{ start: "14:00", end: "20:00" }] })).toEqual([]);
    expect(changeWindowLoosenings(base, { ...base, freezes: [...base.freezes, { startUtc: "2027-02-01T00:00:00.000Z", endUtc: "2027-02-02T00:00:00.000Z", reason: "Audit" }] })).toEqual([]);
  });
  it("names every way a rule gets looser", () => {
    expect(changeWindowLoosenings(base, null)).toEqual(["change window removed, deployments allowed at any time"]);
    expect(changeWindowLoosenings(base, { ...base, weekdays: ["Mon", "Tue", "Sat"] })).toEqual(["more days allowed"]);
    expect(changeWindowLoosenings(base, { ...base, utcWindows: [{ start: "12:00", end: "21:00" }] })).toEqual(["longer or extra hours allowed"]);
    expect(changeWindowLoosenings(base, { ...base, utcWindows: [] })).toEqual(["longer or extra hours allowed"]);
    expect(changeWindowLoosenings(base, { ...base, timeZone: "America/New_York" })).toEqual(["time zone changed"]);
    expect(changeWindowLoosenings(base, { ...base, freezes: [] })).toEqual(["a freeze removed or changed"]);
    expect(changeWindowLoosenings(base, { ...base, recurringFreezes: [] })).toEqual(["a weekly freeze removed or changed"]);
  });
});
