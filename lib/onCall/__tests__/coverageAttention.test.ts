import { describe, expect, it } from "vitest";
import { coverageAttention, coverageGapLine, type CoverageView } from "../coverageAttention";

const NOW = Date.parse("2030-01-02T12:00:00Z");
const gap = (kind: string, from: string, until: string, formerMemberIds: string[] = []) => ({ kind, from, until, lateMinutes: kind === "late" ? 15 : null, formerMemberIds });
const view = (gaps: ReturnType<typeof gap>[], clear = false): CoverageView => ({ days: 14, from: "2030-01-02T12:00:00Z", until: "2030-01-16T12:00:00Z", clear, line: "the line",
  bySeverity: [{ severities: ["critical"], policyName: "P", nobodyHours: 0, lateHours: 0, gaps }] });

describe("coverageAttention", () => {
  it("is null when clear, unreadable or only late", () => {
    expect(coverageAttention(null, NOW)).toBeNull();
    expect(coverageAttention(view([], true), NOW)).toBeNull();
    expect(coverageAttention(view([gap("late", "2030-01-03T00:00:00Z", "2030-01-03T02:00:00Z")]), NOW)).toBeNull();
  });
  it("names the first stretch where a page reaches nobody, soonest first", () => {
    const a = coverageAttention(view([gap("nobody", "2030-01-05T12:00:00Z", "2030-01-06T12:00:00Z"), gap("nobody", "2030-01-02T18:00:00Z", "2030-01-02T20:00:00Z")]), NOW)!;
    expect(a).toMatchObject({ id: "coverage:nobody:2030-01-02T18:00:00Z:2", title: "A critical or high page would reach nobody in 6 h", detail: "the line", stretches: 2 });
  });
  it("says right now for a stretch already running and skips ones that ended", () => {
    expect(coverageAttention(view([gap("nobody", "2030-01-02T10:00:00Z", "2030-01-02T14:00:00Z")]), NOW)!.title).toBe("A critical or high page would reach nobody right now");
    expect(coverageAttention(view([gap("nobody", "2030-01-02T08:00:00Z", "2030-01-02T10:00:00Z")]), NOW)).toBeNull();
  });
  it("says plainly when no policy pages these incidents", () => {
    expect(coverageAttention(view([gap("no_policy", "2030-01-02T12:00:00Z", "2030-01-16T12:00:00Z")]), NOW)!.title).toBe("No escalation policy pages critical or high incidents");
  });
});

describe("coverageGapLine", () => {
  it("writes each kind as one sentence in the schedule's time zone", () => {
    expect(coverageGapLine(gap("nobody", "2030-01-04T12:00:00Z", "2030-01-05T12:00:00Z", ["u9"]), "UTC")).toBe("Fri, Jan 4, 12:00 – Sat, Jan 5, 12:00: a page would reach nobody (shifts of someone who has left)");
    expect(coverageGapLine(gap("late", "2030-01-04T12:00:00Z", "2030-01-04T14:00:00Z"), "UTC")).toContain("the step after 15 minutes reaches someone");
    expect(coverageGapLine(gap("no_policy", "2030-01-04T12:00:00Z", "2030-01-04T14:00:00Z"), "UTC")).toContain("no escalation policy pages these incidents");
  });
});
