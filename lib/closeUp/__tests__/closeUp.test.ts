import { describe, expect, it } from "vitest";
import { buildCloseUp, closeUpMoment, closeUpSpan } from "../closeUp";

const NOW = new Date("2026-12-09T14:40:00Z");
const base = { id: "x", title: "Dana Park borrowed Admin", now: NOW, timeZone: "UTC" };

describe("close-up", () => {
  it("writes spans exactly, to the second", () => {
    expect(closeUpSpan(0)).toBe("0 s");
    expect(closeUpSpan(45_999)).toBe("45 s");
    expect(closeUpSpan(192_000)).toBe("3 min 12 s");
    expect(closeUpSpan(3_600_000)).toBe("1 h");
    expect(closeUpSpan(3_725_000)).toBe("1 h 2 min 5 s");
    expect(closeUpSpan(183_600_000)).toBe("2 d 3 h");
  });

  it("puts steps in time order with the exact time and the gap from the step before", () => {
    const c = buildCloseUp({ ...base, steps: [
      { at: "2026-12-09T13:05:42Z", label: "Approved", by: "Lee Wong" },
      { at: "2026-12-09T13:02:30Z", label: "Asked", by: "Dana Park" },
    ] });
    expect(c.steps.map((s) => [s.label, s.time, s.gap, s.state])).toEqual([["Asked", "13:02:30", null, "done"], ["Approved", "13:05:42", "+3 min 12 s", "done"]]);
    expect(c.span).toBe("2 steps over 3 min 12 s");
  });

  it("names the day only where it changes", () => {
    const c = buildCloseUp({ ...base, steps: [{ at: "2026-12-08T23:59:50Z", label: "A" }, { at: "2026-12-08T23:59:58Z", label: "B" }, { at: "2026-12-09T00:00:03Z", label: "C" }] });
    expect(c.steps.map((s) => s.day)).toEqual(["Tue 8 Dec", null, "Wed 9 Dec"]);
  });

  it("marks what is still to come, and the last thing that happened as where things stand", () => {
    const c = buildCloseUp({ ...base, steps: [
      { at: "2026-12-09T13:02:30Z", label: "Asked" },
      { at: "2026-12-09T13:05:42Z", label: "Started" },
      { at: "2026-12-09T15:05:42Z", label: "V19 takes the role back", planned: true },
    ] });
    expect(c.steps.map((s) => s.state)).toEqual(["done", "now", "next"]);
    expect(c.steps[2].gap).toBe("+2 h");
  });

  it("never invents a time: a step without one says so and breaks the gap chain", () => {
    const c = buildCloseUp({ ...base, steps: [{ at: "2026-12-09T13:02:30Z", label: "Asked" }, { at: null, label: "Approved" }, { at: "not a date", label: "Started" }] });
    expect(c.steps.map((s) => [s.state, s.time, s.gap])).toEqual([["done", "13:02:30", null], ["missing", null, null], ["missing", null, null]]);
    expect(c.span).toBeNull();
    expect(closeUpMoment(null)).toBe("Not recorded");
    expect(closeUpMoment("2026-12-09T14:40:12Z", "UTC")).toBe("Wed 9 Dec, 14:40:12");
  });

  it("drops empty facts", () => {
    const c = buildCloseUp({ ...base, steps: [], facts: [{ label: "Role", value: "Admin" }, null, false, { label: "Ticket", value: " " }, { label: "Record", value: "pag_1", mono: true }] });
    expect(c.facts).toEqual([{ label: "Role", value: "Admin" }, { label: "Record", value: "pag_1", mono: true }]);
  });
});
