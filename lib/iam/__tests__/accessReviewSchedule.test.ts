import { describe, expect, it } from "vitest";
import {
  checkReviewScheduleInput, lastRunText, needsOverdueReminder, nextReviewAt, reviewPeriodStart, reviewScheduleErrorText, reviewScheduleSummary,
  scheduledDueAt, scheduledReviewName, type ReviewScheduleView,
} from "../accessReviewSchedule";
import { accessReviewErrorText } from "../accessReviewShared";

const at = new Date("2026-12-05T10:00:00Z");

describe("recurring access review periods", () => {
  it("starts each period on the first day of the month, quarter, half-year or year", () => {
    expect(reviewPeriodStart("monthly", at).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(reviewPeriodStart("quarterly", at).toISOString()).toBe("2026-10-01T00:00:00.000Z");
    expect(reviewPeriodStart("semiannual", at).toISOString()).toBe("2026-07-01T00:00:00.000Z");
    expect(reviewPeriodStart("annual", at).toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  it("opens the next review at 14:00 UTC on the first day of the next period, across year ends", () => {
    expect(nextReviewAt("monthly", at).toISOString()).toBe("2027-01-01T14:00:00.000Z");
    expect(nextReviewAt("quarterly", at).toISOString()).toBe("2027-01-01T14:00:00.000Z");
    expect(nextReviewAt("semiannual", new Date("2026-03-31T23:59:59Z")).toISOString()).toBe("2026-07-01T14:00:00.000Z");
    expect(nextReviewAt("annual", at).toISOString()).toBe("2027-01-01T14:00:00.000Z");
    // Run at the start time itself: the next one is a whole period later, never the same instant.
    const start = new Date("2027-01-01T14:00:00Z");
    expect(nextReviewAt("quarterly", start).toISOString()).toBe("2027-04-01T14:00:00.000Z");
  });

  it("names reviews after their period", () => {
    const jan = new Date("2027-01-01T14:00:00Z");
    expect(scheduledReviewName("monthly", jan)).toBe("2027-01 access review");
    expect(scheduledReviewName("quarterly", jan)).toBe("2027 Q1 access review");
    expect(scheduledReviewName("semiannual", new Date("2027-07-01T14:00:00Z"))).toBe("2027 H2 access review");
    expect(scheduledReviewName("annual", jan)).toBe("2027 access review");
  });

  it("sets the due date a number of days after opening", () => {
    expect(scheduledDueAt(new Date("2027-01-01T14:00:00Z"), 14).toISOString()).toBe("2027-01-15T14:00:00.000Z");
  });
});

describe("schedule input", () => {
  it("accepts a valid schedule with defaults", () => {
    expect(checkReviewScheduleInput({ cadence: "quarterly" })).toEqual({ ok: true, enabled: true, cadence: "quarterly", dueDays: 14, unusedDays: 90 });
    expect(checkReviewScheduleInput({ cadence: "annual", enabled: false, dueDays: 30, unusedDays: 180 })).toEqual({ ok: true, enabled: false, cadence: "annual", dueDays: 30, unusedDays: 180 });
  });

  it("refuses unknown cadences, out-of-range numbers and a due date after the next review opens", () => {
    expect(checkReviewScheduleInput({ cadence: "weekly" })).toEqual({ ok: false, error: "invalid_cadence" });
    expect(checkReviewScheduleInput({ cadence: "quarterly", dueDays: 2 })).toEqual({ ok: false, error: "invalid_due_days" });
    expect(checkReviewScheduleInput({ cadence: "quarterly", dueDays: 61 })).toEqual({ ok: false, error: "invalid_due_days" });
    expect(checkReviewScheduleInput({ cadence: "quarterly", dueDays: 7.5 })).toEqual({ ok: false, error: "invalid_due_days" });
    expect(checkReviewScheduleInput({ cadence: "quarterly", unusedDays: 6 })).toEqual({ ok: false, error: "invalid_unused_days" });
    expect(checkReviewScheduleInput({ cadence: "monthly", dueDays: 28 })).toEqual({ ok: false, error: "due_after_next_review" });
    expect(checkReviewScheduleInput({ cadence: "monthly", dueDays: 27 }).ok).toBe(true);
  });

  it("has plain words for every refusal, also through the shared access review text", () => {
    for (const code of ["invalid_cadence", "invalid_due_days", "invalid_unused_days", "due_after_next_review", "workspace_admin_required"]) {
      expect(reviewScheduleErrorText(code)).not.toMatch(/couldn't be saved/);
    }
    expect(accessReviewErrorText("due_after_next_review")).toBe(reviewScheduleErrorText("due_after_next_review"));
  });
});

describe("reminders and summaries", () => {
  it("reminds once about an open review past its due date", () => {
    const due = new Date("2026-12-01T00:00:00Z");
    expect(needsOverdueReminder({ status: "open", dueAt: due, remindedAt: null }, at)).toBe(true);
    expect(needsOverdueReminder({ status: "open", dueAt: due, remindedAt: at }, at)).toBe(false);
    expect(needsOverdueReminder({ status: "completed", dueAt: due, remindedAt: null }, at)).toBe(false);
    expect(needsOverdueReminder({ status: "open", dueAt: null, remindedAt: null }, at)).toBe(false);
    expect(needsOverdueReminder({ status: "open", dueAt: new Date("2026-12-31T00:00:00Z"), remindedAt: null }, at)).toBe(false);
  });

  it("describes the schedule and the last run in plain words", () => {
    const s: ReviewScheduleView = { enabled: true, cadence: "quarterly", dueDays: 14, unusedDays: 90, nextRunAt: "2027-01-01T14:00:00.000Z", lastRunAt: "2026-10-01T14:00:00.000Z", lastStatus: "skipped_open_review", lastCampaignId: null, updatedAt: at.toISOString(), updatedByUserId: "u" };
    expect(reviewScheduleSummary(s)).toBe("Every quarter. Next review opens 2027-01-01 and is due 14 days later.");
    expect(reviewScheduleSummary(null)).toMatch(/No recurring review/);
    expect(reviewScheduleSummary({ ...s, enabled: false })).toMatch(/No recurring review/);
    expect(lastRunText(s)).toMatch(/previous one was still open/);
    expect(lastRunText({ ...s, lastStatus: "opened" })).toBe("Last review opened 2026-10-01.");
    expect(lastRunText({ ...s, lastRunAt: null })).toBeNull();
  });
});
