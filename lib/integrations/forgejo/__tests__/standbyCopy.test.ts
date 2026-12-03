import { describe, expect, it } from "vitest";
import { assessStandbyCopy, describeStandbyCopy, parseGoDurationMinutes } from "../standbyCopy";

const now = new Date("2026-12-03T12:00:00Z");
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

describe("parseGoDurationMinutes", () => {
  it("reads Forgejo's Go durations", () => {
    expect(parseGoDurationMinutes("10m0s")).toBe(10);
    expect(parseGoDurationMinutes("8h0m0s")).toBe(480);
    expect(parseGoDurationMinutes("1h30m")).toBe(90);
    expect(parseGoDurationMinutes("0s")).toBe(0);
  });

  it("refuses anything else", () => {
    expect(parseGoDurationMinutes("10 minutes")).toBeNull();
    expect(parseGoDurationMinutes("10m junk")).toBeNull();
    expect(parseGoDurationMinutes("")).toBeNull();
    expect(parseGoDurationMinutes(null)).toBeNull();
  });
});

describe("assessStandbyCopy", () => {
  it("is fresh within twice its interval, late within a day, stale after", () => {
    expect(assessStandbyCopy({ mirrorUpdatedAt: ago(15), mirrorInterval: "10m0s", now }).state).toBe("fresh");
    expect(assessStandbyCopy({ mirrorUpdatedAt: ago(21), mirrorInterval: "10m0s", now }).state).toBe("late");
    expect(assessStandbyCopy({ mirrorUpdatedAt: ago(24 * 60 + 1), mirrorInterval: "10m0s", now })).toEqual({
      state: "stale", ageMinutes: 1441, intervalMinutes: 10,
    });
  });

  it("applies a stricter caller limit, never a looser one", () => {
    expect(assessStandbyCopy({ mirrorUpdatedAt: ago(90), mirrorInterval: "8h0m0s", now }).state).toBe("fresh");
    expect(assessStandbyCopy({ mirrorUpdatedAt: ago(90), mirrorInterval: "8h0m0s", now, maxFreshMinutes: 60 }).state).toBe("late");
    expect(assessStandbyCopy({ mirrorUpdatedAt: ago(25), mirrorInterval: "10m0s", now, maxFreshMinutes: 600 }).state).toBe("late");
  });

  it("treats Go's zero time and missing times as never synced, and interval 0 as refresh off", () => {
    expect(assessStandbyCopy({ mirrorUpdatedAt: "0001-01-01T00:00:00Z", mirrorInterval: "10m0s", now }).state).toBe("never_synced");
    expect(assessStandbyCopy({ mirrorUpdatedAt: null, mirrorInterval: null, now })).toEqual({
      state: "never_synced", ageMinutes: null, intervalMinutes: 480,
    });
    expect(assessStandbyCopy({ mirrorUpdatedAt: ago(5), mirrorInterval: "0s", now }).state).toBe("refresh_off");
  });

  it("describes each state in plain words", () => {
    expect(describeStandbyCopy(assessStandbyCopy({ mirrorUpdatedAt: ago(3), mirrorInterval: "10m0s", now }))).toBe("Up to date · refreshed 3 min ago");
    expect(describeStandbyCopy(assessStandbyCopy({ mirrorUpdatedAt: ago(3 * 1440), mirrorInterval: "10m0s", now })))
      .toBe("Stale · last refreshed 3 days ago; don't rely on it as a fallback");
  });
});
