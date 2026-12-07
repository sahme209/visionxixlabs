import { describe, expect, it } from "vitest";
import { MAX_COVER_HOURS, renderCoverEmail, validateCover } from "../onCallKernel";
import { formatAgo, formatCountdown, nextStepWords, scheduleStrip, timelineSegments } from "../onCallPresentation";

const NOW = new Date("2026-12-07T12:00:00.000Z");
const H = 3_600_000;
const at = (hours: number) => new Date(NOW.getTime() + hours * H).toISOString();
const ctx = { userId: "user_ana", isAdmin: false, participantUserIds: ["user_ana", "user_ben"], now: NOW };

describe("I'll cover", () => {
  it("covers from now for the caller, never for someone else", () => {
    const v = validateCover({ scheduleId: "sched_1", endsAt: at(4), userId: "user_ben" }, ctx);
    expect(v).toEqual({ ok: true, value: { scheduleId: "sched_1", userId: "user_ana", startsAt: NOW, endsAt: new Date(at(4)) } });
  });

  it("only people in the rotation, or owners and admins, can cover", () => {
    expect(validateCover({ scheduleId: "sched_1", endsAt: at(1) }, { ...ctx, userId: "user_cat" })).toEqual({ ok: false, error: "cover_not_participant" });
    expect(validateCover({ scheduleId: "sched_1", endsAt: at(1) }, { ...ctx, userId: "user_cat", isAdmin: true }).ok).toBe(true);
  });

  it("refuses windows in the past, back to front, or longer than a week", () => {
    expect(validateCover({ scheduleId: "sched_1", endsAt: at(-1) }, ctx)).toEqual({ ok: false, error: "window_invalid" });
    expect(validateCover({ scheduleId: "sched_1", startsAt: at(-1), endsAt: at(2) }, ctx)).toEqual({ ok: false, error: "window_in_past" });
    expect(validateCover({ scheduleId: "sched_1", endsAt: at(MAX_COVER_HOURS + 1) }, ctx)).toEqual({ ok: false, error: "cover_too_long" });
    expect(validateCover({ scheduleId: "nope nope", endsAt: at(1) }, ctx)).toEqual({ ok: false, error: "invalid_payload" });
  });

  it("a start a few seconds ago (clock skew) is moved up to now", () => {
    const v = validateCover({ scheduleId: "sched_1", startsAt: new Date(NOW.getTime() - 30_000).toISOString(), endsAt: at(1) }, ctx);
    expect(v.ok && v.value.startsAt.getTime()).toBe(NOW.getTime());
  });

  it("the email tells the replaced person who covers, when, and how to undo it, escaping names", () => {
    const mail = renderCoverEmail({ coverName: "Ana <b>", scheduleName: "Platform", from: "Mon 9:00", until: "Mon 17:00" });
    expect(mail.subject).toBe("[V19 On-call] Ana <b> is covering your shift on Platform");
    expect(mail.text).toContain("from Mon 9:00 to Mon 17:00");
    expect(mail.text).toContain("hand it back");
    expect(mail.html).toContain("Ana &lt;b&gt;");
    expect(mail.html).not.toContain("<b>");
  });
});

describe("shift strip", () => {
  it("clips shifts to the strip and lays them out in percent", () => {
    const segs = timelineSegments([
      { userId: "b", from: at(24), until: at(96), kind: "rotation" },
      { userId: "a", from: at(-10), until: at(24), kind: "rotation" },
      { userId: "x", from: at(-5), until: at(-1), kind: "rotation" },
    ], NOW.toISOString(), 72);
    expect(segs.map((s) => [s.userId, s.left, s.width])).toEqual([["a", 0, 33.33], ["b", 33.33, 66.67]]);
  });

  it("returns nothing for a bad start or span", () => {
    expect(timelineSegments([{ userId: "a", from: at(0), until: at(1), kind: "rotation" }], "not a date", 72)).toEqual([]);
    expect(timelineSegments([{ userId: "a", from: at(0), until: at(1), kind: "rotation" }], NOW.toISOString(), 0)).toEqual([]);
  });

  it("draws the rotation underneath a cover, 3 days for day shifts and 7 for weekly ones", () => {
    const schedule = {
      shiftHours: 24,
      now: { userId: "ana", source: "override", from: at(0), until: at(4) },
      rotation: { userId: "ben", from: at(-6), until: at(18) },
      next: [{ userId: "ben", from: at(-6), until: at(18) }, { userId: "cat", from: at(18), until: at(42) }],
      overrides: [{ id: "ovr_1", userId: "ana", startsAt: at(0), endsAt: at(4) }],
    };
    const strip = scheduleStrip(schedule, NOW.toISOString());
    expect(strip.hours).toBe(72);
    expect(strip.rotation.map((s) => s.userId)).toEqual(["ben", "cat"]);
    expect(strip.covering).toEqual([expect.objectContaining({ id: "ovr_1", userId: "ana", kind: "cover", left: 0 })]);
    expect(scheduleStrip({ ...schedule, shiftHours: 168 }, NOW.toISOString()).hours).toBe(168);
  });
});

describe("countdowns and freshness", () => {
  it("counts down in plain words", () => {
    expect(formatCountdown(0)).toBe("now");
    expect(formatCountdown(245_000)).toBe("4:05");
    expect(formatCountdown(72 * 60_000)).toBe("1 h 12 min");
    expect(formatCountdown(2 * H)).toBe("2 h");
    expect(formatCountdown(49 * H)).toBe("2 days");
  });

  it("says how long ago V19 last heard", () => {
    expect(formatAgo(3_000)).toBe("just now");
    expect(formatAgo(40_000)).toBe("40 s ago");
    expect(formatAgo(3 * 60_000)).toBe("3 min ago");
    expect(formatAgo(2 * H)).toBe("2 h ago");
  });

  it("names who a waiting page moves to next and when", () => {
    const name = (id: string | null | undefined) => (id === "ben" ? "Ben" : "Somebody");
    const now = NOW.getTime();
    expect(nextStepWords({ status: "triggered", nextEscalationAt: at(0.1), nextStep: { at: at(0.1), userId: "ben", scheduleName: null } }, name, now))
      .toBe("Moves to Ben in 6:00 if nobody acknowledges");
    expect(nextStepWords({ status: "triggered", nextEscalationAt: at(0.1), nextStep: { at: at(0.1), userId: null, scheduleName: "Platform" } }, name, now))
      .toBe("Moves to whoever is on call in Platform in 6:00 if nobody acknowledges");
    expect(nextStepWords({ status: "triggered", nextEscalationAt: null, nextStep: null }, name, now)).toMatch(/run out/);
    expect(nextStepWords({ status: "acknowledged", nextEscalationAt: null }, name, now)).toBeNull();
  });
});
