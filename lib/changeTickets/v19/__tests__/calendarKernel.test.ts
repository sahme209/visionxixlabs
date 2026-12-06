import { describe, expect, it } from "vitest";
import { buildCalendar, findSlots, renderIcs } from "../calendarKernel";

const D = (s: string) => new Date(s);
const prod = { id: "e1", slug: "prod", name: "Production", production: true,
  changeWindowRule: { weekdays: ["Mon", "Tue", "Wed", "Thu"], utcWindows: [{ start: "20:00", end: "23:00" }], freezes: [{ startUtc: "2026-12-09T00:00:00Z", endUtc: "2026-12-10T00:00:00Z", reason: "Payroll run" }] } };
const ticket = (id: string, key: string, s: string, e: string, state = "approved") => ({ id, key, title: key, environmentId: "e1", state, risk: "medium", windowStart: D(s), windowEnd: D(e), requestedBy: "u" });

describe("buildCalendar", () => {
  const cal = buildCalendar({
    environments: [prod],
    tickets: [
      ticket("a", "V19-1", "2026-12-07T20:00:00Z", "2026-12-07T21:00:00Z"),
      ticket("b", "V19-2", "2026-12-07T20:30:00Z", "2026-12-07T21:30:00Z", "awaiting_approval"),
      ticket("c", "V19-3", "2026-12-08T19:00:00Z", "2026-12-08T21:00:00Z"),
      ticket("d", "V19-4", "2026-12-09T20:00:00Z", "2026-12-09T21:00:00Z"),
      ticket("e", "V19-5", "2026-12-09T20:00:00Z", "2026-12-09T21:00:00Z", "cancelled"),
    ],
    external: [{ key: "CHG0012345", provider: "servicenow", environmentSlug: "prod", state: "approved", windowStart: D("2026-12-10T20:00:00Z"), windowEnd: D("2026-12-10T21:00:00Z") }],
    deploys: [{ id: "x", environmentId: "e1", repositoryFullName: "acme/web", startedAt: D("2026-12-07T20:10:00Z"), finishedAt: D("2026-12-07T20:20:00Z"), status: "completed", conclusion: "success", changeTicket: "V19-1" }],
    from: D("2026-12-07T00:00:00Z"), days: 7,
  });
  const env = cal.environments[0];
  it("expands windows and freezes from the environment's rule", () => {
    expect(env.windows?.some((w) => w.start === "2026-12-07T20:00:00.000Z" && w.end === "2026-12-07T23:00:00.000Z")).toBe(true);
    expect(env.windows?.some((w) => w.start.startsWith("2026-12-11"))).toBe(false); // Friday has no window
    expect(env.freezes).toEqual([{ start: "2026-12-09T00:00:00.000Z", end: "2026-12-10T00:00:00.000Z", reason: "Payroll run" }]);
    expect(env.external.map((x) => x.key)).toEqual(["CHG0012345"]);
    expect(env.deploys.map((d) => d.changeTicket)).toEqual(["V19-1"]);
  });
  it("flags overlaps, freezes and window gaps for open tickets only", () => {
    const kinds = cal.conflicts.map((c) => `${c.kind}:${c.ticketKey}${c.otherKey ? `/${c.otherKey}` : ""}`).sort();
    expect(kinds).toEqual(["freeze:V19-4", "outside_window:V19-3", "overlap:V19-1/V19-2"]);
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

describe("renderIcs", () => {
  it("writes a valid, escaped and folded calendar", () => {
    const ics = renderIcs("V19 changes", [{ uid: "t1@v19", start: D("2026-12-07T20:00:00Z"), end: D("2026-12-07T21:00:00Z"), summary: "V19-1 Ship, the fix; now", description: "x".repeat(120), tentative: true }], D("2026-12-06T00:00:00Z"));
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("DTSTART:20261207T200000Z");
    expect(ics).toContain("SUMMARY:V19-1 Ship\\, the fix\\; now");
    expect(ics).toContain("STATUS:TENTATIVE");
    expect(ics.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
});
