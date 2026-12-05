import { describe, expect, it } from "vitest";
import { describeAnomaly, detectAnomalies, detectAnomaly, median, rollingDailyCounts } from "../anomaly";

const NOW = new Date("2026-12-05T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

describe("rollingDailyCounts", () => {
  it("buckets into 24-hour windows ending now and ignores future/old rows", () => {
    const c = rollingDailyCounts([hoursAgo(1), hoursAgo(23), hoursAgo(25), hoursAgo(-1), hoursAgo(24 * 20)], NOW);
    expect(c.length).toBe(15);
    expect(c[0]).toBe(2);
    expect(c[1]).toBe(1);
    expect(c.reduce((a, b) => a + b, 0)).toBe(3);
  });
});

describe("detectAnomaly", () => {
  it("median handles odd and even lists", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBe(0);
  });
  it("flags a clear spike in support conversations", () => {
    const a = detectAnomaly("support_conversations", [30, 3, 4, 2, 5, 3, 4, 3, 2, 4, 3, 5, 4, 3, 2]);
    expect(a?.kind).toBe("spike");
    expect(describeAnomaly(a!)).toContain("30 in the last 24 hours");
  });
  it("ignores normal days and small numbers on a quiet product", () => {
    expect(detectAnomaly("support_conversations", [5, 3, 4, 2, 5, 3, 4, 3, 2, 4, 3, 5, 4, 3, 2])).toBeNull();
    expect(detectAnomaly("support_conversations", [3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBeNull();
    expect(detectAnomaly("support_escalations", [4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])?.kind).toBe("spike");
  });
  it("needs a week of history", () => {
    expect(detectAnomaly("support_conversations", [50, 1, 1])).toBeNull();
  });
  it("flags sign-ups dropping to zero only when they are normally several a day", () => {
    expect(detectAnomaly("signups", [0, 6, 7, 5, 8, 6, 5, 7, 6, 5, 6, 7, 8, 5, 6])?.kind).toBe("drop");
    expect(detectAnomaly("signups", [0, 1, 0, 2, 1, 0, 1, 0, 0, 1, 2, 0, 1, 0, 1])).toBeNull();
    expect(detectAnomaly("signups", [1, 6, 7, 5, 8, 6, 5, 7, 6, 5, 6, 7, 8, 5, 6])).toBeNull();
  });
  it("detectAnomalies only reports the metrics given", () => {
    expect(detectAnomalies({ support_not_solved: [5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }).map((a) => a.metric)).toEqual(["support_not_solved"]);
  });
});
