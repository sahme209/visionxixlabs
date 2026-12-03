import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dueJobs, loadJobs, matches, parseSchedule } from "../../deploy/self-hosted/cron.mjs";

const at = (iso: string) => new Date(iso);

describe("self-hosted cron runner", () => {
  it("loads every cron in vercel.json", () => {
    const expected = JSON.parse(readFileSync("vercel.json", "utf8")).crons.map((c: { path: string }) => c.path);
    expect(loadJobs().map((j: { path: string }) => j.path)).toEqual(expected);
  });

  it("matches steps, lists, ranges and fixed times in UTC", () => {
    expect(matches(parseSchedule("*/5 * * * *"), at("2026-12-03T17:10:00Z"))).toBe(true);
    expect(matches(parseSchedule("*/5 * * * *"), at("2026-12-03T17:11:00Z"))).toBe(false);
    expect(matches(parseSchedule("0 9 * * 1-5"), at("2026-12-03T09:00:00Z"))).toBe(true); // Thursday
    expect(matches(parseSchedule("0 9 * * 1-5"), at("2026-12-05T09:00:00Z"))).toBe(false); // Saturday
    expect(matches(parseSchedule("20 6 1 * *"), at("2026-12-01T06:20:00Z"))).toBe(true);
    expect(matches(parseSchedule("20 6 1 * *"), at("2026-12-02T06:20:00Z"))).toBe(false);
    expect(matches(parseSchedule("0 14 * * 7"), at("2026-12-06T14:00:00Z"))).toBe(true); // 7 = Sunday
  });

  it("uses the cron OR rule when both day fields are set", () => {
    const s = parseSchedule("0 0 1 * 1");
    expect(matches(s, at("2026-12-01T00:00:00Z"))).toBe(true); // the 1st
    expect(matches(s, at("2026-12-07T00:00:00Z"))).toBe(true); // a Monday
    expect(matches(s, at("2026-12-08T00:00:00Z"))).toBe(false);
  });

  it("runs the every-5-minute jobs at :05 and the hourly status sample at :05", () => {
    const due = dueJobs(loadJobs(), at("2026-12-03T17:05:00Z")).map((j: { path: string }) => j.path);
    expect(due).toContain("/api/cron/status-sample");
    expect(due).toContain("/api/cron/audit-stream");
    expect(due).not.toContain("/api/cron/seal-audit");
  });

  it("refuses malformed schedules", () => {
    expect(() => parseSchedule("* * * *")).toThrow();
    expect(() => parseSchedule("61 * * * *")).toThrow();
    expect(() => parseSchedule("a * * * *")).toThrow();
  });
});
