/** Slot signals (pure): which slots are announced, who is emailed, which are missed, and the words. */
import { describe, expect, it } from "vitest";
import type { CalendarDeploy, CalendarSlot } from "../calendarKernel";
import { bookedByPipeline, emailOnOpening, missedSummary, openingEmail, slotSignalData, slotsMissed, slotsOpening } from "../slotSignals";

const NOW = new Date("2026-12-12T10:00:00Z");
const slot = (over: Partial<CalendarSlot> = {}): CalendarSlot => ({
  id: "s1", environmentId: "env_prod", title: "ledger v9", repositoryFullName: "acme/ledger", ref: null, note: "private note", startsAt: "2026-12-12T10:10:00.000Z", endsAt: "2026-12-12T10:40:00.000Z",
  bookedBy: "Dana Park", bookedByUserId: "u1", status: "booked", cancelledAt: null, cancelledBy: null, createdAt: "2026-12-11T09:00:00.000Z", seriesId: null, ...over,
});

describe("slotsOpening", () => {
  it("takes a slot from 15 minutes before its start until it ends", () => {
    const at = (iso: string) => slotsOpening([slot()], new Date(iso)).length;
    expect(at("2026-12-12T09:54:59Z")).toBe(0);
    expect(at("2026-12-12T09:55:00Z")).toBe(1);
    expect(at("2026-12-12T10:39:59Z")).toBe(1);
    expect(at("2026-12-12T10:40:00Z")).toBe(0);
  });
  it("never takes a cancelled slot", () => {
    expect(slotsOpening([slot({ status: "cancelled" })], NOW)).toEqual([]);
  });
});

describe("emailOnOpening", () => {
  it("emails a person who booked well ahead", () => {
    expect(emailOnOpening(slot())).toBe(true);
  });
  it("skips a slot booked less than 30 minutes before it opens: they just booked it", () => {
    expect(emailOnOpening(slot({ createdAt: "2026-12-12T09:30:00.000Z" }))).toBe(false);
    expect(emailOnOpening(slot({ createdAt: "2026-12-12T09:25:00.000Z" }))).toBe(true);
  });
  it("skips a pipeline's slot and a slot with nobody behind it", () => {
    expect(bookedByPipeline({ bookedBy: "Dana Park (API key ci-prod)" })).toBe(true);
    expect(bookedByPipeline({ bookedBy: "Dana Park (API key)" })).toBe(true);
    expect(bookedByPipeline({ bookedBy: "Dana (Platform) Park" })).toBe(false);
    expect(emailOnOpening(slot({ bookedBy: "Dana Park (API key ci-prod)" }))).toBe(false);
    expect(emailOnOpening(slot({ bookedByUserId: null }))).toBe(false);
  });
});

describe("slotsMissed", () => {
  const ended = slot({ startsAt: "2026-12-12T06:00:00.000Z", endsAt: "2026-12-12T06:30:00.000Z" });
  const deploy = (over: Partial<CalendarDeploy> = {}): CalendarDeploy => ({ id: "d1", environmentId: "env_prod", at: "2026-12-12T06:20:00.000Z", startedAt: "2026-12-12T06:10:00.000Z", repositoryFullName: "acme/ledger", ...over });
  it("reports a slot once its 2 hours of grace ran out with no deploy", () => {
    expect(slotsMissed([ended], [], NOW).map((s) => s.id)).toEqual(["s1"]);
  });
  it("waits while a late deploy could still come", () => {
    expect(slotsMissed([ended], [], new Date("2026-12-12T08:29:00Z"))).toEqual([]);
  });
  it("is quiet when a deploy went out in the slot, or late", () => {
    expect(slotsMissed([ended], [deploy()], NOW)).toEqual([]);
    expect(slotsMissed([ended], [deploy({ startedAt: "2026-12-12T07:45:00.000Z", at: "2026-12-12T07:50:00.000Z" })], NOW)).toEqual([]);
  });
  it("doesn't count another repository's deploy, or one already matched to an earlier slot", () => {
    expect(slotsMissed([ended], [deploy({ repositoryFullName: "acme/other" })], NOW).length).toBe(1);
    const earlier = slot({ id: "s0", startsAt: "2026-12-12T05:55:00.000Z", endsAt: "2026-12-12T06:15:00.000Z" });
    expect(slotsMissed([earlier, ended], [deploy()], NOW).map((s) => s.id)).toEqual(["s1"]);
  });
  it("leaves old history alone and never reports a cancelled slot", () => {
    expect(slotsMissed([slot({ startsAt: "2026-12-11T06:00:00.000Z", endsAt: "2026-12-11T06:30:00.000Z" })], [], NOW)).toEqual([]);
    expect(slotsMissed([{ ...ended, status: "cancelled" }], [], NOW)).toEqual([]);
  });
});

describe("words and payload", () => {
  it("carries the slot without its note", () => {
    const data = slotSignalData(slot(), "Production");
    expect(data).toMatchObject({ slotId: "s1", environment: "Production", title: "ledger v9", opensAt: "2026-12-12T09:55:00.000Z", bookedBy: "Dana Park", seriesId: null });
    expect(JSON.stringify(data)).not.toContain("private note");
  });
  it("says a slot is a plan unless the environment needs one", () => {
    const plan = openingEmail({ slot: slot(), environmentName: "Production", slotRequired: false, url: "https://v19.example/control/governance" });
    expect(plan.subject).toBe("Your deploy slot on Production is open");
    expect(plan.text).toContain("A slot is a plan, not a permission");
    expect(plan.text).toContain("2026-12-12 10:10 UTC");
    const rule = openingEmail({ slot: slot({ title: '<b>"x"</b>' }), environmentName: "Production", slotRequired: true, url: "https://v19.example/control/governance" });
    expect(rule.text).toContain("Production needs a booked slot");
    expect(rule.html).toContain("&lt;b&gt;&quot;x&quot;&lt;/b&gt;");
    expect(rule.html).not.toContain("<b>");
  });
  it("says a missed slot in one sentence", () => {
    expect(missedSummary(slot(), "Production")).toBe('Dana Park\'s slot "ledger v9" on Production (2026-12-12 10:10 UTC to 2026-12-12 10:40 UTC) ended and no deploy went out in it or in the 2 hours after.');
  });
});
