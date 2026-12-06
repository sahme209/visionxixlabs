import { describe, expect, it } from "vitest";
import {
  agendaHeadline, checkSentences, checkSlot, freezeSpans, parseCalendarPolicy, parsePolicyChange, parseSlotInput, reconcile, reconciliationSummary, slotGateFit, upcomingSlots,
  DEFAULT_CALENDAR_POLICY, type CalendarDeploy, type CalendarEnvironment, type CalendarSlot,
} from "../calendarKernel";

// Wednesday 2026-12-09 10:00 UTC.
const NOW = new Date("2026-12-09T10:00:00Z");
const WEEKDAY_WINDOW = { weekdays: ["Mon", "Tue", "Wed", "Thu"], utcWindows: [{ start: "09:00", end: "17:00" }], freezes: [{ startUtc: "2026-12-10T12:00:00Z", endUtc: "2026-12-11T00:00:00Z", reason: "Quarter end" }] };
const PROD: CalendarEnvironment = { id: "env_prod", name: "Production", changeWindowRuleJson: WEEKDAY_WINDOW, laneMode: "one_at_a_time" };
const STAGING: CalendarEnvironment = { id: "env_stg", name: "Staging", changeWindowRuleJson: null };
const slot = (over: Partial<CalendarSlot>): CalendarSlot => ({ id: "s1", environmentId: "env_prod", title: "card-portal v3.2", startsAt: "2026-12-09T13:00:00Z", endsAt: "2026-12-09T14:00:00Z", bookedBy: "Dana Park", bookedByUserId: "u1", status: "booked", createdAt: "2026-12-08T09:00:00Z", ...over });
const deploy = (over: Partial<CalendarDeploy>): CalendarDeploy => ({ id: "d1", environmentId: "env_prod", at: "2026-12-09T13:20:00Z", startedAt: "2026-12-09T13:10:00Z", ...over });

describe("booking input", () => {
  const body = { environmentId: "env_prod", title: "  card-portal\nv3.2 ", startsAt: "2026-12-09T13:00:00Z", endsAt: "2026-12-09T14:00:00Z", repositoryFullName: "acme/card-portal" };
  it("cleans the title and accepts a slot inside the limits", () => {
    const r = parseSlotInput(body, NOW);
    expect(r.ok && r.value.title).toBe("card-portal v3.2");
  });
  it.each([
    [{ title: " " }, "slot_title_required"], [{ startsAt: "soon" }, "slot_time_invalid"], [{ startsAt: "2026-12-09T08:00:00Z" }, "slot_in_past"],
    [{ endsAt: "2026-12-09T13:03:00Z" }, "slot_too_short"], [{ endsAt: "2026-12-10T02:00:00Z" }, "slot_too_long"],
    [{ startsAt: "2027-04-01T13:00:00Z", endsAt: "2027-04-01T14:00:00Z" }, "slot_too_far_ahead"], [{ repositoryFullName: "not a repo" }, "slot_repository_invalid"],
    [{ environmentId: "../x" }, "environment_not_found"],
  ])("refuses %o with %s", (over, error) => {
    const r = parseSlotInput({ ...body, ...over }, NOW);
    expect(r.ok ? "ok" : r.error).toBe(error);
  });
});

describe("fit with the release gate", () => {
  it("fits inside the window", () => expect(slotGateFit(WEEKDAY_WINDOW, new Date("2026-12-09T13:00:00Z"), new Date("2026-12-09T14:00:00Z"))).toEqual({ kind: "fits" }));
  it("says when the window closes part-way", () => expect(slotGateFit(WEEKDAY_WINDOW, new Date("2026-12-09T16:30:00Z"), new Date("2026-12-09T17:30:00Z"))).toEqual({ kind: "closes_during", at: "2026-12-09T17:00:00.000Z" }));
  it("is closed at the start outside the window, with the next opening", () => {
    const fit = slotGateFit(WEEKDAY_WINDOW, new Date("2026-12-09T18:00:00Z"), new Date("2026-12-09T19:00:00Z"));
    expect(fit.kind).toBe("closed_at_start");
  });
  it("is frozen at the start inside a freeze", () => expect(slotGateFit(WEEKDAY_WINDOW, new Date("2026-12-10T13:00:00Z"), new Date("2026-12-10T14:00:00Z"))).toMatchObject({ kind: "frozen_at_start", reason: "Quarter end" }));
  it("says when a freeze starts part-way", () => expect(slotGateFit(WEEKDAY_WINDOW, new Date("2026-12-10T11:30:00Z"), new Date("2026-12-10T12:30:00Z"))).toMatchObject({ kind: "frozen_during", reason: "Quarter end" }));
  it("can't fit an unreadable rule", () => expect(slotGateFit("nonsense", new Date(), new Date()).kind).toBe("unreadable"));
  it("always fits an environment without a rule", () => expect(slotGateFit(null, new Date("2026-12-12T03:00:00Z"), new Date("2026-12-12T04:00:00Z")).kind).toBe("fits"));
});

describe("checking a slot", () => {
  const at = (a: string, b: string) => ({ startsAt: new Date(a), endsAt: new Date(b) });
  it("refuses a slot the gate would refuse, whatever the overlap rule", () => {
    expect(checkSlot({ environment: PROD, ...at("2026-12-09T18:00:00Z", "2026-12-09T19:00:00Z"), slots: [], policy: DEFAULT_CALENDAR_POLICY })).toMatchObject({ verdict: "refuse", refusal: "slot_gate_closed" });
    expect(checkSlot({ environment: PROD, ...at("2026-12-10T13:00:00Z", "2026-12-10T14:00:00Z"), slots: [], policy: DEFAULT_CALENDAR_POLICY })).toMatchObject({ verdict: "refuse", refusal: "slot_frozen" });
  });
  it("warns on an overlap, or refuses it when the workspace refuses overlaps", () => {
    const other = slot({ id: "s0", bookedBy: "Sam Lee", startsAt: "2026-12-09T13:30:00Z", endsAt: "2026-12-09T14:30:00Z" });
    const warn = checkSlot({ environment: PROD, ...at("2026-12-09T13:00:00Z", "2026-12-09T14:00:00Z"), slots: [other], policy: DEFAULT_CALENDAR_POLICY });
    expect(warn.verdict).toBe("warn");
    expect(checkSentences(warn, "Production", new Date("2026-12-09T13:00:00Z"), "UTC").join(" ")).toContain("Overlaps Sam Lee (card-portal v3.2, 13:30 to 14:30). One deploy at a time is on for Production");
    expect(checkSlot({ environment: PROD, ...at("2026-12-09T13:00:00Z", "2026-12-09T14:00:00Z"), slots: [other], policy: { ...DEFAULT_CALENDAR_POLICY, overlap: "refuse" } })).toMatchObject({ verdict: "refuse", refusal: "slot_overlaps" });
  });
  it("ignores cancelled slots, slots on other environments and touching ends", () => {
    const slots = [slot({ id: "a", status: "cancelled" }), slot({ id: "b", environmentId: "env_stg" }), slot({ id: "c", startsAt: "2026-12-09T14:00:00Z", endsAt: "2026-12-09T15:00:00Z" })];
    expect(checkSlot({ environment: PROD, ...at("2026-12-09T13:00:00Z", "2026-12-09T14:00:00Z"), slots, policy: { ...DEFAULT_CALENDAR_POLICY, overlap: "refuse" } }).verdict).toBe("clear");
  });
});

describe("planned against what happened", () => {
  it("matches on time, late and didn't happen, and lists deploys without a slot", () => {
    const later = new Date("2026-12-09T20:00:00Z");
    const slots = [
      slot({ id: "on" }),
      slot({ id: "late", startsAt: "2026-12-09T10:00:00Z", endsAt: "2026-12-09T10:30:00Z", repositoryFullName: "acme/api" }),
      slot({ id: "miss", startsAt: "2026-12-09T15:00:00Z", endsAt: "2026-12-09T15:30:00Z", environmentId: "env_stg" }),
      slot({ id: "gone", status: "cancelled" }),
    ];
    const deploys = [deploy({ id: "d-on" }), deploy({ id: "d-late", startedAt: "2026-12-09T11:00:00Z", at: "2026-12-09T11:05:00Z", repositoryFullName: "acme/api" }), deploy({ id: "d-free", environmentId: "env_stg", startedAt: "2026-12-09T09:00:00Z", at: "2026-12-09T09:05:00Z" })];
    const r = reconcile(slots, deploys, later);
    expect(Object.fromEntries(r.slots.map((x) => [x.slot.id, x.outcome]))).toEqual({ late: "late", on: "on_time", miss: "missed", gone: "cancelled" });
    expect(r.slots.find((x) => x.slot.id === "late")?.lateByMs).toBe(30 * 60_000);
    expect(r.unplanned.map((d) => d.id)).toEqual(["d-free"]);
    expect(reconciliationSummary(r, Date.parse("2026-12-09T00:00:00Z"), later.getTime())).toBe("3 slots: 1 went out on time, 1 late, 1 didn't happen. 1 deploy went out without a slot.");
  });
  it("doesn't match a deploy from another repository when the slot names one", () => {
    const r = reconcile([slot({ repositoryFullName: "acme/web" })], [deploy({ repositoryFullName: "acme/api" })], new Date("2026-12-09T13:30:00Z"));
    expect(r.slots[0].outcome).toBe("now");
    expect(r.unplanned).toHaveLength(1);
  });
  it("gives a slot two hours after it ends before calling it missed", () => {
    expect(reconcile([slot({})], [], new Date("2026-12-09T15:00:00Z")).slots[0].outcome).toBe("overdue");
    expect(reconcile([slot({})], [], new Date("2026-12-09T16:30:00Z")).slots[0].outcome).toBe("missed");
  });
});

describe("the agenda re-checks booked slots against today's rules", () => {
  it("flags a slot a freeze now covers", () => {
    const upcoming = upcomingSlots([slot({ startsAt: "2026-12-10T13:00:00Z", endsAt: "2026-12-10T14:00:00Z" })], [PROD, STAGING], DEFAULT_CALENDAR_POLICY, NOW);
    expect(upcoming[0].check.verdict).toBe("refuse");
    expect(agendaHeadline(upcoming)).toBe("1 slot booked ahead. 1 now falls where the gate would refuse the deploy.");
  });
  it("checks a slot already under way from now", () => {
    const upcoming = upcomingSlots([slot({ startsAt: "2026-12-09T09:30:00Z", endsAt: "2026-12-09T10:30:00Z" })], [PROD], DEFAULT_CALENDAR_POLICY, NOW);
    expect(upcoming[0].check.verdict).toBe("clear");
    expect(agendaHeadline([])).toBe("Nothing booked ahead.");
  });
});

describe("freezes for the subscribed calendar", () => {
  it("finds one-off and weekly freezes", () => {
    const env: CalendarEnvironment = { id: "e", name: "Prod", changeWindowRuleJson: { freezes: [{ startUtc: "2026-12-10T12:00:00Z", endUtc: "2026-12-11T00:00:00Z", reason: "Quarter end" }], recurringFreezes: [{ weekdays: ["Fri"], start: "16:00", end: "24:00", reason: "No Friday deploys" }] } };
    const spans = freezeSpans([env, STAGING], new Date("2026-12-09T00:00:00Z"), new Date("2026-12-12T00:00:00Z"));
    expect(spans).toEqual([
      { environmentId: "e", from: "2026-12-10T12:00:00.000Z", to: "2026-12-11T00:00:00.000Z", reason: "Quarter end" },
      { environmentId: "e", from: "2026-12-11T16:00:00.000Z", to: "2026-12-12T00:00:00.000Z", reason: "No Friday deploys" },
    ]);
  });
});

describe("rules", () => {
  it("defaults unknown stored values and accepts only known changes", () => {
    expect(parseCalendarPolicy({ feeds: "maybe", feedDetail: "busy", overlap: "refuse" })).toEqual({ feeds: "on", feedDetail: "busy", overlap: "refuse" });
    expect(parsePolicyChange({ feeds: "off", feedDetail: "full", overlap: "warn" })).toEqual({ feeds: "off", feedDetail: "full", overlap: "warn" });
    expect(parsePolicyChange({ feeds: "off", feedDetail: "full" })).toBeNull();
  });
});
