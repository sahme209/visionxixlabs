import { describe, expect, it } from "vitest";
import { coverageReport } from "../coverage";

const H = 3_600_000;
const now = new Date("2026-12-10T00:00:00Z");
const at = (hours: number) => new Date(now.getTime() + hours * H);
const members = new Set(["ana", "bo"]);
const policy = (steps: unknown, extra: Partial<{ id: string; severities: string[] }> = {}) => ({
  id: extra.id ?? "p1", name: "Primary", severities: extra.severities ?? ["high", "critical"], stepsJson: steps, repeatTimes: 0, createdAt: new Date("2026-01-01"),
});
const sched = (participantUserIds: string[], start = at(-24), shiftHours = 24) => ({ id: "s1", rotationStartAt: start, shiftHours, participantUserIds });

describe("coverageReport", () => {
  it("is clear when the first step always reaches a member", () => {
    const r = coverageReport({ policies: [policy([{ afterMinutes: 0, target: { kind: "schedule", id: "s1" } }])], schedules: [sched(["ana", "bo"])], overrides: [], memberIds: members, now });
    expect(r.clear).toBe(true);
    expect(r.bySeverity).toHaveLength(1);
    expect(r.bySeverity[0].severities).toEqual(["critical", "high"]);
    expect(r.line).toMatch(/every critical and high page reaches someone at once/);
  });

  it("finds the shifts of someone who left the workspace", () => {
    const r = coverageReport({ policies: [policy([{ afterMinutes: 0, target: { kind: "schedule", id: "s1" } }])], schedules: [sched(["ana", "gone"])], overrides: [], memberIds: members, now });
    // Shift 0 started at -24h (ana), shift 1 = [0,24) gone, shift 2 ana, shift 3 gone ... 7 of 14 days uncovered.
    expect(r.clear).toBe(false);
    const gaps = r.bySeverity[0].gaps;
    expect(gaps[0]).toMatchObject({ kind: "nobody", from: at(0), until: at(24), formerMemberIds: ["gone"] });
    expect(r.bySeverity[0].nobodyHours).toBe(7 * 24);
    expect(r.line).toMatch(/a critical or high page would reach nobody for 7 days/);
  });

  it("a cover fills a gap", () => {
    const r = coverageReport({
      policies: [policy([{ afterMinutes: 0, target: { kind: "schedule", id: "s1" } }])], schedules: [sched(["ana", "gone"])],
      overrides: [{ scheduleId: "s1", userId: "bo", startsAt: at(0), endsAt: at(12) }], memberIds: members, now, days: 1,
    });
    expect(r.bySeverity[0].gaps).toEqual([expect.objectContaining({ kind: "nobody", from: at(12), until: at(24) })]);
  });

  it("calls it late when only a later step reaches someone", () => {
    const r = coverageReport({
      policies: [policy([{ afterMinutes: 0, target: { kind: "schedule", id: "s1" } }, { afterMinutes: 15, target: { kind: "user", id: "bo" } }])],
      schedules: [sched(["gone"])], overrides: [], memberIds: members, now, days: 2,
    });
    expect(r.bySeverity[0].gaps).toEqual([expect.objectContaining({ kind: "late", lateMinutes: 15, from: at(0), until: at(48) })]);
    expect(r.bySeverity[0].lateHours).toBe(48);
    expect(r.line).toMatch(/reach someone only after the first step for 2 days/);
  });

  it("counts the time before a rotation starts", () => {
    const r = coverageReport({ policies: [policy([{ afterMinutes: 0, target: { kind: "schedule", id: "s1" } }])], schedules: [sched(["ana"], at(6))], overrides: [], memberIds: members, now, days: 1 });
    expect(r.bySeverity[0].gaps).toEqual([expect.objectContaining({ kind: "nobody", from: at(0), until: at(6) })]);
    expect(r.line).toMatch(/nobody for 6 hours/);
  });

  it("says when no policy pages for a severity, per policy", () => {
    const r = coverageReport({ policies: [policy([{ afterMinutes: 0, target: { kind: "user", id: "ana" } }], { severities: ["critical"] })], schedules: [], overrides: [], memberIds: members, now });
    expect(r.bySeverity.map((s) => [s.severities, s.gaps.map((g) => g.kind)])).toEqual([[["critical"], []], [["high"], ["no_policy"]]]);
    expect(r.line).toBe("In the next 14 days, no escalation policy pages for high incidents, as the schedules stand now.");
  });

  it("checks a delayed step at the moment it fires", () => {
    // Step 2 fires 60 minutes after the page; bo covers s2 until +3h, so pages before +2h reach bo late, later ones nobody.
    const r = coverageReport({
      policies: [policy([{ afterMinutes: 0, target: { kind: "schedule", id: "s1" } }, { afterMinutes: 60, target: { kind: "schedule", id: "s2" } }])],
      schedules: [sched(["gone"]), { id: "s2", rotationStartAt: at(-24), shiftHours: 24, participantUserIds: [] }],
      overrides: [{ scheduleId: "s2", userId: "bo", startsAt: at(-1), endsAt: at(3) }], memberIds: members, now, days: 1,
    });
    expect(r.bySeverity[0].gaps.map((g) => [g.kind, g.from.getTime(), g.until.getTime(), g.lateMinutes])).toEqual([
      ["late", at(0).getTime(), at(2).getTime(), 60],
      ["nobody", at(2).getTime(), at(24).getTime(), undefined],
    ]);
  });
});
