import { describe, expect, it } from "vitest";
import type { CalendarSlot } from "../calendarKernel";
import { decideSlotGate, slotGateEnabled, slotHolderIds, slotOpenAt, SLOT_GATE_TAG, withSlotGate } from "../slotGate";

const NOW = new Date("2026-12-09T10:00:00Z");
const slot = (over: Partial<CalendarSlot>): CalendarSlot => ({ id: "s1", environmentId: "env_prod", title: "card-portal v3.2", startsAt: "2026-12-09T10:00:00Z", endsAt: "2026-12-09T11:00:00Z", bookedBy: "Dana Park", bookedByUserId: "u1", status: "booked", createdAt: "2026-12-08T09:00:00Z", ...over });
const gate = (slots: CalendarSlot[], userId = "u1", enabled = true) => decideSlotGate({ enabled, environmentId: "env_prod", environmentName: "Production", slots, userId, now: NOW });

describe("the slot-gate:on tag", () => {
  it("is read case-insensitively and only from string tags", () => {
    expect(slotGateEnabled(["Slot-Gate:On"])).toBe(true);
    expect(slotGateEnabled(["slot-gate:off", 3, null])).toBe(false);
    expect(slotGateEnabled(null)).toBe(false);
  });
  it("switches on and off keeping the other tags in order, never twice", () => {
    expect(withSlotGate(["guard:strict", "slo:99.9"], true)).toEqual(["guard:strict", "slo:99.9", SLOT_GATE_TAG]);
    expect(withSlotGate(["a", SLOT_GATE_TAG, "b"], true)).toEqual(["a", "b", SLOT_GATE_TAG]);
    expect(withSlotGate(["a", "SLOT-GATE:ON", "b"], false)).toEqual(["a", "b"]);
    expect(withSlotGate(undefined, false)).toEqual([]);
  });
});

describe("when a slot is open", () => {
  it("opens 15 minutes before it starts and closes at its end", () => {
    const s = slot({ startsAt: "2026-12-09T10:15:00Z", endsAt: "2026-12-09T10:45:00Z" });
    expect(slotOpenAt(s, "env_prod", NOW)).toBe(true);
    expect(slotOpenAt(s, "env_prod", new Date("2026-12-09T09:59:59Z"))).toBe(false);
    expect(slotOpenAt(s, "env_prod", new Date("2026-12-09T10:45:00Z"))).toBe(false);
  });
  it("never counts a cancelled slot, another environment, or unreadable times", () => {
    expect(slotOpenAt(slot({ status: "cancelled" }), "env_prod", NOW)).toBe(false);
    expect(slotOpenAt(slot({}), "env_stg", NOW)).toBe(false);
    expect(slotOpenAt(slot({ startsAt: "garbage" }), "env_prod", NOW)).toBe(false);
  });
  it("lists the people whose own slot is open now", () => {
    const slots = [slot({ id: "a" }), slot({ id: "b", bookedByUserId: "u2", startsAt: "2026-12-09T12:00:00Z", endsAt: "2026-12-09T13:00:00Z" }), slot({ id: "c", bookedByUserId: null })];
    expect([...slotHolderIds(slots, "env_prod", NOW)]).toEqual(["u1"]);
  });
});

describe("the deploy gate", () => {
  it("lets anything through with the rule off", () => {
    expect(gate([], "u9", false)).toEqual({ ok: true, slotId: null });
  });
  it("lets the holder deploy inside their own open slot and names it", () => {
    expect(gate([slot({})])).toEqual({ ok: true, slotId: "s1" });
  });
  it("refuses someone else in the holder's slot, naming the holder and when it ends", () => {
    const r = gate([slot({})], "u2");
    expect(r).toMatchObject({ ok: false, error: "deploy_slot_required", bookedBy: { label: "Dana Park", endsAt: "2026-12-09T11:00:00Z" } });
    if (!r.ok) expect(r.message).toBe("Production takes deploys only in a booked slot, and Dana Park has it booked right now. Book your own time in Deployments → Calendar.");
  });
  it("tells someone whose slot is later that it hasn't opened yet", () => {
    const r = gate([slot({ startsAt: "2026-12-09T14:00:00Z", endsAt: "2026-12-09T15:00:00Z" })]);
    expect(r).toMatchObject({ ok: false, yourNextSlot: { id: "s1", startsAt: "2026-12-09T14:00:00Z" } });
    if (!r.ok) expect(r.message).toContain("Yours hasn't opened yet");
  });
  it("refuses with no slot at all, and never counts a cancelled one", () => {
    const r = gate([slot({ status: "cancelled" })]);
    expect(r).toMatchObject({ ok: false, error: "deploy_slot_required" });
    if (!r.ok) {
      expect(r.message).toContain("you have none open now");
      expect(r.bookedBy).toBeUndefined();
    }
  });
  it("treats a slot that has ended as gone", () => {
    expect(gate([slot({ startsAt: "2026-12-09T08:00:00Z", endsAt: "2026-12-09T10:00:00Z" })]).ok).toBe(false);
  });
});
