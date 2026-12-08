import { describe, expect, it } from "vitest";
import vercelConfig from "@/vercel.json";
import { cadenceOf, describeSchedule, nextRun, parseCronSchedule, previousRun } from "../engineSchedule";

const at = (iso: string) => new Date(iso);
const p = (s: string) => {
  const parsed = parseCronSchedule(s);
  if (!parsed) throw new Error(`unparsed ${s}`);
  return parsed;
};

describe("engine schedule", () => {
  it("parses every schedule in vercel.json", () => {
    for (const c of (vercelConfig as { crons: Array<{ schedule: string }> }).crons) expect(parseCronSchedule(c.schedule), c.schedule).not.toBeNull();
  });

  it("rejects malformed schedules", () => {
    for (const bad of ["", "* * * *", "61 * * * *", "*/0 * * * *", "a * * * *"]) expect(parseCronSchedule(bad)).toBeNull();
  });

  it("finds the previous and next run", () => {
    expect(previousRun(p("*/5 * * * *"), at("2026-12-07T10:07:30Z"))?.toISOString()).toBe("2026-12-07T10:05:00.000Z");
    expect(nextRun(p("*/5 * * * *"), at("2026-12-07T10:05:00Z"))?.toISOString()).toBe("2026-12-07T10:10:00.000Z");
    expect(previousRun(p("40 6 * * *"), at("2026-12-07T06:39:00Z"))?.toISOString()).toBe("2026-12-06T06:40:00.000Z");
    expect(nextRun(p("0 9 * * 1-5"), at("2026-12-11T09:00:00Z"))?.toISOString()).toBe("2026-12-14T09:00:00.000Z"); // Fri → Mon
    expect(previousRun(p("20 6 1 * *"), at("2026-12-07T00:00:00Z"))?.toISOString()).toBe("2026-12-01T06:20:00.000Z");
  });

  it("groups and describes schedules in plain words", () => {
    expect([cadenceOf(p("* * * * *")), describeSchedule(p("* * * * *"))]).toEqual(["every_minute", "Every minute"]);
    expect([cadenceOf(p("*/15 * * * *")), describeSchedule(p("*/15 * * * *"))]).toEqual(["minutes", "Every 15 minutes"]);
    expect([cadenceOf(p("5 * * * *")), describeSchedule(p("5 * * * *"))]).toEqual(["hourly", "Hourly at :05"]);
    expect([cadenceOf(p("40 6 * * *")), describeSchedule(p("40 6 * * *"))]).toEqual(["daily", "Daily at 06:40 UTC"]);
    expect([cadenceOf(p("0 9 * * 1-5")), describeSchedule(p("0 9 * * 1-5"))]).toEqual(["weekly_or_less", "Weekdays at 09:00 UTC"]);
    expect(describeSchedule(p("0 14 * * 1"))).toBe("Mon at 14:00 UTC");
    expect(describeSchedule(p("20 6 1 * *"))).toBe("Monthly on day 1 at 06:20 UTC");
  });
});
