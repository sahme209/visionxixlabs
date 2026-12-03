import { describe, expect, it } from "vitest";
import { linearForecast, trendSeries } from "../trends";

const NOW = new Date("2026-12-03T00:00:00Z");
const weeksAgo = (w: number, extraDays = 1) => new Date(NOW.getTime() - (w * 7 - extraDays) * 86_400_000).toISOString();

describe("linearForecast", () => {
  it("extends a straight line and never goes below zero", () => {
    expect(linearForecast([1, 2, 3, 4], 2)).toEqual([5, 6]);
    expect(linearForecast([4, 3, 2, 1], 3)).toEqual([0, 0, 0]);
    expect(linearForecast([2, 2, 2], 1)).toEqual([2]);
    expect(linearForecast([], 3)).toEqual([]);
  });
});

describe("trendSeries", () => {
  it("counts per week, compares the last 4 weeks with the 4 before and forecasts", () => {
    const dates = [weeksAgo(1), weeksAgo(1), weeksAgo(2), weeksAgo(3), weeksAgo(5), weeksAgo(6), null];
    const s = trendSeries("workspaces", "New workspaces", dates, NOW, 8, 4);
    expect(s.weeks).toHaveLength(8);
    expect(s.weeks.reduce((t, w) => t + w.value, 0)).toBe(6);
    expect(s.last4).toBe(4);
    expect(s.prev4).toBe(2);
    expect(s.changePct).toBe(100);
    expect(s.forecast).toHaveLength(4);
    expect(s.forecastTotal).not.toBeNull();
  });
  it("gives no forecast with fewer than 4 weeks of history", () => {
    const s = trendSeries("paying", "New paying", [weeksAgo(1)], NOW);
    expect(s.forecast).toEqual([]);
    expect(s.forecastTotal).toBeNull();
    expect(s.changePct).toBeNull();
  });
});
