import { describe, expect, it } from "vitest";
import type { CalendarEnvironment, CalendarSlot, SlotCheck } from "../calendarKernel";
import { apiSlot, bookingWarnings, parseApiSlotRequest, retriedSlot, slotStanding } from "../slotApi";

const NOW = new Date("2026-12-09T10:00:00Z");
const slot = (over: Partial<CalendarSlot>): CalendarSlot => ({ id: "s1", environmentId: "env_prod", title: "api@3f2a91c", startsAt: "2026-12-09T10:30:00Z", endsAt: "2026-12-09T11:00:00Z", bookedBy: "Dana Park (API key ci)", bookedByUserId: "u1", status: "booked", createdAt: "2026-12-09T09:00:00Z", ...over });
const env = (over: Partial<CalendarEnvironment> = {}): CalendarEnvironment => ({ id: "env_prod", name: "Production", changeWindowRuleJson: null, slotRequired: true, ...over });
const parse = (body: unknown) => parseApiSlotRequest(body, NOW);

describe("reading a booking request", () => {
  it("defaults to now for 30 minutes", () => {
    const r = parse({ environment: "production", title: "api@3f2a91c" });
    expect(r).toMatchObject({ ok: true, value: { environment: "production", title: "api@3f2a91c", placement: { kind: "at", startsAt: NOW, endsAt: new Date("2026-12-09T10:30:00Z") } } });
  });
  it("takes an exact time with minutes or an end", () => {
    expect(parse({ environment: "production", title: "x", startsAt: "2026-12-09T14:00:00+02:00", minutes: 45 })).toMatchObject({ ok: true, value: { placement: { kind: "at", startsAt: new Date("2026-12-09T12:00:00Z"), endsAt: new Date("2026-12-09T12:45:00Z") } } });
    expect(parse({ environment: "production", title: "x", startsAt: "2026-12-09T12:00:00Z", endsAt: "2026-12-09T13:00:00Z" })).toMatchObject({ ok: true, value: { placement: { kind: "at", endsAt: new Date("2026-12-09T13:00:00Z") } } });
  });
  it("asks for the next clear time with a length", () => {
    expect(parse({ environment: "production", title: "x", startsAt: "next", minutes: 20 })).toMatchObject({ ok: true, value: { placement: { kind: "next", minutes: 20 } } });
    expect(parse({ environment: "production", title: "x", startsAt: "next", endsAt: "2026-12-09T13:00:00Z" })).toMatchObject({ ok: false, error: "invalid_payload" });
  });
  it("refuses unknown fields, both minutes and endsAt, bad lengths and times without an offset", () => {
    expect(parse({ environment: "production", title: "x", deployNow: true })).toMatchObject({ ok: false, detail: "Unknown field: deployNow." });
    expect(parse({ environment: "production", title: "x", minutes: 30, endsAt: "2026-12-09T13:00:00Z" })).toMatchObject({ ok: false });
    for (const minutes of [4, 721, 30.5, "30"]) expect(parse({ environment: "production", title: "x", minutes })).toMatchObject({ ok: false });
    expect(parse({ environment: "production", title: "x", startsAt: "2026-12-09T12:00:00" })).toMatchObject({ ok: false });
    expect(parse({ environment: "production", title: "x", startsAt: "tomorrow" })).toMatchObject({ ok: false });
  });
  it("needs an environment slug and a title", () => {
    expect(parse({ title: "x" })).toMatchObject({ ok: false, error: "environment_required" });
    expect(parse({ environment: "Prod!", title: "x" })).toMatchObject({ ok: false, error: "invalid_payload" });
    expect(parse({ environment: "production", title: "  " })).toMatchObject({ ok: false, error: "invalid_payload" });
    expect(parse([])).toMatchObject({ ok: false, error: "invalid_payload" });
    expect(parse({ environment: "production", title: "x", repository: 3 })).toMatchObject({ ok: false, error: "invalid_payload" });
  });
});

describe("a retried booking", () => {
  const input = { environmentId: "env_prod", ownerId: "u1", title: "API@3f2a91c ", now: NOW };
  it("gets back the owner's own slot with the same title that hasn't ended", () => {
    expect(retriedSlot([slot({ id: "late", startsAt: "2026-12-09T12:00:00Z", endsAt: "2026-12-09T12:30:00Z" }), slot({})], input)?.id).toBe("s1");
  });
  it("never reuses someone else's, a cancelled, an ended slot or another environment's", () => {
    expect(retriedSlot([slot({ bookedByUserId: "u2" })], input)).toBeNull();
    expect(retriedSlot([slot({ status: "cancelled" })], input)).toBeNull();
    expect(retriedSlot([slot({ endsAt: "2026-12-09T10:00:00Z" })], input)).toBeNull();
    expect(retriedSlot([slot({ environmentId: "env_stg" })], input)).toBeNull();
    expect(retriedSlot([slot({ title: "api@other" })], input)).toBeNull();
  });
});

describe("a slot as the API shows it", () => {
  it("says when it opens, whose it is and whether it is open now", () => {
    expect(apiSlot(slot({}), "production", "u1", NOW)).toMatchObject({ environment: "production", opensAt: "2026-12-09T10:15:00.000Z", yours: true, openNow: false });
    expect(apiSlot(slot({ startsAt: "2026-12-09T10:10:00Z" }), "production", "u2", NOW)).toMatchObject({ yours: false, openNow: true });
  });
});

describe("where the key's owner stands", () => {
  const stand = (slots: CalendarSlot[], e = env()) => slotStanding({ environment: e, slots, ownerId: "u1", now: NOW });
  it("may always deploy where no slot is needed", () => {
    expect(stand([], env({ slotRequired: false }))).toMatchObject({ slotRequired: false, mayDeployNow: true, yourOpenSlot: null });
  });
  it("may deploy inside their own open slot, and says the other gates still decide", () => {
    const s = stand([slot({ startsAt: "2026-12-09T10:10:00Z" })]);
    expect(s).toMatchObject({ slotRequired: true, mayDeployNow: true, yourOpenSlot: "s1" });
    expect(s.message).toContain("other gates still decide");
  });
  it("says when their own slot opens", () => {
    expect(stand([slot({ startsAt: "2026-12-09T11:00:00Z", endsAt: "2026-12-09T11:30:00Z" })])).toMatchObject({ mayDeployNow: false, yourNextSlot: { id: "s1", opensAt: "2026-12-09T10:45:00.000Z" } });
  });
  it("names who holds it now, and how to book by API when they have nothing", () => {
    expect(stand([slot({ bookedByUserId: "u2", bookedBy: "Sam", startsAt: "2026-12-09T09:30:00Z" })]).message).toContain("Sam has it until 2026-12-09T11:00:00Z");
    expect(stand([]).message).toContain("POST /api/v1/deploy-slots");
  });
});

describe("booking warnings", () => {
  const check = (over: Partial<SlotCheck>): SlotCheck => ({ verdict: "warn", fit: { kind: "fits" }, overlaps: [], oneAtATime: false, ...over });
  it("are empty for a clear slot and name each warning otherwise", () => {
    expect(bookingWarnings(check({ verdict: "clear" }))).toEqual([]);
    expect(bookingWarnings(check({ fit: { kind: "closes_during", at: "2026-12-09T18:00:00Z" } }))[0]).toContain("closes at 2026-12-09T18:00:00Z");
    expect(bookingWarnings(check({ fit: { kind: "frozen_during", at: "2026-12-09T18:00:00Z", reason: "Holiday" } }))[0]).toContain("Holiday");
    expect(bookingWarnings(check({ overlaps: [slot({ bookedBy: "Sam" })] }))[0]).toContain("Sam's slot");
  });
});
