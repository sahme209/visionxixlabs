import { describe, expect, it } from "vitest";
import { bookingFacts, environmentSpans, findSlots } from "../calendarKernel";

const D = (s: string) => new Date(s);
const prod = { id: "e1", slug: "prod", name: "Production", production: true,
  changeWindowRule: { weekdays: ["Mon", "Tue", "Wed", "Thu"], utcWindows: [{ start: "20:00", end: "23:00" }], freezes: [{ startUtc: "2026-12-09T00:00:00Z", endUtc: "2026-12-10T00:00:00Z", reason: "Payroll run" }] } };

describe("environmentSpans and bookingFacts", () => {
  const spans = environmentSpans(prod.changeWindowRule, Date.parse("2026-12-07T00:00:00Z"), 7);
  const at = (a: string, b: string) => ({ start: Date.parse(a), end: Date.parse(b) });
  it("expands windows and freezes from the environment's rule", () => {
    expect(spans.windows?.some((w) => w.start === Date.parse("2026-12-07T20:00:00Z") && w.end === Date.parse("2026-12-07T23:00:00Z"))).toBe(true);
    expect(spans.windows?.some((w) => new Date(w.start).toISOString().startsWith("2026-12-11"))).toBe(false); // Friday has no window
    expect(spans.freezes.map((f) => f.reason)).toEqual(["Payroll run"]);
  });
  it("names freezes, window gaps and overlapping bookings", () => {
    expect(bookingFacts(at("2026-12-09T20:00:00Z", "2026-12-09T21:00:00Z"), spans, []).freeze).toBe("Payroll run");
    expect(bookingFacts(at("2026-12-08T19:00:00Z", "2026-12-08T21:00:00Z"), spans, []).outsideWindows).toBe(true);
    const f = bookingFacts(at("2026-12-07T20:30:00Z", "2026-12-07T21:30:00Z"), spans, [{ ...at("2026-12-07T20:00:00Z", "2026-12-07T21:00:00Z"), key: "V19-1" }]);
    expect(f).toMatchObject({ freeze: null, outsideWindows: false });
    expect(f.overlapping.map((o) => o.key)).toEqual(["V19-1"]);
  });
});

describe("findSlots", () => {
  const from = D("2026-12-07T12:00:00Z"); // Monday
  it("returns one slot per free stretch, inside windows and outside freezes and bookings", () => {
    const r = findSlots({ changeWindowRule: prod.changeWindowRule, minutes: 60, from, days: 7, booked: [{ start: Date.parse("2026-12-07T20:00:00Z"), end: Date.parse("2026-12-07T21:00:00Z") }], history: [] });
    expect(r.slots.map((s) => s.start)).toEqual(["2026-12-07T21:00:00.000Z", "2026-12-08T20:00:00.000Z", "2026-12-10T20:00:00.000Z"]);
    expect(r.quietest).toBeNull();
  });
  it("names the hour with the fewest failures only with enough history", () => {
    const history = [
      ...Array.from({ length: 6 }, (_, i) => ({ at: D(`2026-11-0${i + 1}T20:00:00Z`), failed: i < 3 })),
      ...Array.from({ length: 6 }, (_, i) => ({ at: D(`2026-11-0${i + 1}T22:00:00Z`), failed: false })),
    ];
    const r = findSlots({ changeWindowRule: prod.changeWindowRule, minutes: 60, from, days: 2, booked: [], history });
    expect(r.slots[0].failureNote).toMatch(/3 of 6/);
    expect(r.quietest?.start).toBe("2026-12-07T22:00:00.000Z");
  });
  it("refuses to guess when the rule can't be read", () => {
    expect(findSlots({ changeWindowRule: "nonsense", minutes: 60, from, days: 2, booked: [], history: [] }).ruleUnreadable).toBe(true);
  });
  it("anything goes outside freezes when there are no windows", () => {
    expect(findSlots({ changeWindowRule: null, minutes: 30, from, days: 1, booked: [], history: [] }).slots[0].start).toBe("2026-12-07T12:00:00.000Z");
  });
});
