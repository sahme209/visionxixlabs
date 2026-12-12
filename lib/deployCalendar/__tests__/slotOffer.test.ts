/** The Agent's slot offer (pure): it checks the time like the booking and never books. */
import { describe, expect, it } from "vitest";
import { DEFAULT_CALENDAR_POLICY, type CalendarEnvironment, type CalendarSlot } from "../calendarKernel";
import { buildSlotOffer, findEnvironment, parseSlotOfferArgs, readSlotOffer } from "../slotOffer";

const NOW = new Date("2026-12-14T10:00:00Z"); // a Monday
const prod: CalendarEnvironment = { id: "env_prod", name: "Production", changeWindowRuleJson: null, slotRequired: true };
const stage: CalendarEnvironment = { id: "env_stage", name: "Staging", changeWindowRuleJson: null };
const preprod: CalendarEnvironment = { id: "env_pre", name: "Pre-production", changeWindowRuleJson: null };
const FROZEN = { ...prod, changeWindowRuleJson: { weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri"], utcWindows: [{ start: "00:00", end: "23:59" }], freezes: [{ startUtc: "2026-12-15T00:00:00Z", endUtc: "2026-12-16T00:00:00Z", reason: "Card network change" }] } };
const slot = (over: Partial<CalendarSlot> = {}): CalendarSlot => ({ id: "s1", environmentId: "env_prod", title: "other", startsAt: "2026-12-14T14:00:00.000Z", endsAt: "2026-12-14T14:30:00.000Z", bookedBy: "Sam Ortiz", status: "booked", createdAt: NOW.toISOString(), ...over });
const parse = (args: Record<string, unknown>) => { const r = parseSlotOfferArgs(args, NOW); if (!r.ok) throw new Error(r.error); return r.value; };
const offer = (args: Record<string, unknown>, envs = [prod, stage], slots: CalendarSlot[] = []) => buildSlotOffer({ args: parse(args), environments: envs, slots, policy: DEFAULT_CALENDAR_POLICY, now: NOW });

describe("parseSlotOfferArgs", () => {
  it("needs an environment and a title, and defaults to the next 30 clear minutes", () => {
    expect(parseSlotOfferArgs({ title: "x" }, NOW)).toEqual({ ok: false, error: "environment_required" });
    expect(parseSlotOfferArgs({ environment: "prod" }, NOW)).toEqual({ ok: false, error: "title_required" });
    expect(parse({ environment: "prod", title: "ledger" })).toMatchObject({ when: "next", minutes: 30, repository: null });
  });
  it("refuses a bad length, time or repository", () => {
    expect(parseSlotOfferArgs({ environment: "p", title: "t", minutes: 2 }, NOW)).toEqual({ ok: false, error: "invalid_minutes" });
    expect(parseSlotOfferArgs({ environment: "p", title: "t", startsAt: "tomorrow" }, NOW)).toEqual({ ok: false, error: "invalid_start" });
    expect(parseSlotOfferArgs({ environment: "p", title: "t", startsAt: "2026-12-14T14:00:00" }, NOW)).toEqual({ ok: false, error: "invalid_start" });
    expect(parseSlotOfferArgs({ environment: "p", title: "t", startsAt: "2026-12-13T14:00:00Z" }, NOW)).toEqual({ ok: false, error: "slot_in_past" });
    expect(parseSlotOfferArgs({ environment: "p", title: "t", startsAt: "2027-06-01T14:00:00Z" }, NOW)).toEqual({ ok: false, error: "slot_too_far_ahead" });
    expect(parseSlotOfferArgs({ environment: "p", title: "t", repository: "not a repo" }, NOW)).toEqual({ ok: false, error: "invalid_repository" });
  });
});

describe("findEnvironment", () => {
  it("takes an exact name before a partial one, and says when several fit", () => {
    expect(findEnvironment([prod, preprod], "production")).toBe(prod);
    expect(findEnvironment([prod, stage], "prod")).toBe(prod);
    expect(findEnvironment([prod, preprod], "prod")).toEqual([prod, preprod]);
    expect(findEnvironment([prod], "qa")).toBeNull();
  });
});

describe("buildSlotOffer", () => {
  it("offers a clear exact time", () => {
    expect(offer({ environment: "production", title: "ledger v9", startsAt: "2026-12-14T16:00:00Z", minutes: 45, repository: "acme/ledger" })).toMatchObject({
      kind: "deploy_slot_offer", environmentId: "env_prod", title: "ledger v9", repositoryFullName: "acme/ledger", startsAt: "2026-12-14T16:00:00.000Z", endsAt: "2026-12-14T16:45:00.000Z", verdict: "clear", warnings: [], slotRequired: true,
    });
  });
  it("offers an overlapping time with the warning in words", () => {
    const r = offer({ environment: "production", title: "ledger", startsAt: "2026-12-14T14:15:00Z" }, [prod], [slot()]);
    expect(r).toMatchObject({ kind: "deploy_slot_offer", verdict: "warn" });
    if (r.kind !== "deploy_slot_offer") throw new Error("expected an offer");
    expect(r.warnings.join(" ")).toContain("Overlaps Sam Ortiz");
    expect(r.warnings.join(" ")).not.toContain("Inside");
  });
  it("finds the next clear time past another slot", () => {
    const r = offer({ environment: "production", title: "ledger" }, [prod], [slot({ startsAt: "2026-12-14T10:00:00.000Z", endsAt: "2026-12-14T11:00:00.000Z" })]);
    expect(r).toMatchObject({ kind: "deploy_slot_offer", startsAt: "2026-12-14T11:00:00.000Z", verdict: "clear" });
  });
  it("refuses a frozen time, says why, and offers clear times instead", () => {
    const r = offer({ environment: "production", title: "ledger", startsAt: "2026-12-15T12:00:00Z" }, [FROZEN]);
    expect(r).toMatchObject({ kind: "deploy_slot_refused", reason: "slot_frozen" });
    if (r.kind !== "deploy_slot_refused") throw new Error("expected a refusal");
    expect(r.message).toContain("Card network change");
    expect(r.openings?.length).toBeGreaterThan(0);
  });
  it("asks which environment when the name fits none or several", () => {
    expect(offer({ environment: "qa", title: "x" })).toMatchObject({ kind: "deploy_slot_refused", reason: "environment_not_found", environments: ["Production", "Staging"] });
    expect(offer({ environment: "prod", title: "x" }, [prod, preprod])).toMatchObject({ kind: "deploy_slot_refused", reason: "environment_ambiguous" });
  });
  it("never counts a cancelled slot or another environment's slot", () => {
    const r = offer({ environment: "production", title: "ledger", startsAt: "2026-12-14T14:00:00Z" }, [prod, stage], [slot({ status: "cancelled" }), slot({ id: "s2", environmentId: "env_stage" })]);
    expect(r).toMatchObject({ kind: "deploy_slot_offer", verdict: "clear" });
  });
});

describe("readSlotOffer", () => {
  it("reads a stored offer, bare or wrapped, and nothing else", () => {
    const r = offer({ environment: "production", title: "ledger v9", startsAt: "2026-12-14T16:00:00Z" });
    expect(readSlotOffer(r)).toMatchObject({ environmentId: "env_prod", title: "ledger v9" });
    expect(readSlotOffer({ result: r })).toMatchObject({ environmentId: "env_prod" });
    expect(readSlotOffer({ kind: "deploy_slot_refused" })).toBeNull();
    expect(readSlotOffer({ kind: "deploy_slot_offer", environmentId: "e", environment: "P", title: "t", startsAt: "nope", endsAt: "nope" })).toBeNull();
    expect(readSlotOffer(null)).toBeNull();
  });
});
