import { describe, expect, it } from "vitest";
import { alertReviewSummary, checkAlertReview, latestReviews, reviewFromEvent, type AlertReview } from "../alertReview";

const base = { alert: { actorUserId: "maker" }, reviewerUserId: "checker", otherAdmins: 2, latest: null as AlertReview | null };
const review = (outcome: AlertReview["outcome"]): AlertReview => ({ outcome, note: "seen it", byUserId: "x", at: "2027-01-04T10:00:00.000Z" });

describe("checking a security alert", () => {
  it("accepts expected or acting with a trimmed reason", () => {
    expect(checkAlertReview({ ...base, outcome: "expected", note: "  Planned   admin change  " })).toEqual({ ok: true, outcome: "expected", note: "Planned admin change", soleAdmin: false });
    expect(checkAlertReview({ ...base, outcome: "acting", note: "Asking Dana now" })).toMatchObject({ ok: true, outcome: "acting" });
  });

  it("needs a known outcome and a 5 to 300 character reason", () => {
    expect(checkAlertReview({ ...base, outcome: "fine", note: "planned" })).toEqual({ ok: false, error: "invalid_outcome" });
    expect(checkAlertReview({ ...base, outcome: "expected", note: " ok " })).toEqual({ ok: false, error: "note_required" });
    expect(checkAlertReview({ ...base, outcome: "expected", note: 42 })).toEqual({ ok: false, error: "note_required" });
    expect(checkAlertReview({ ...base, outcome: "expected", note: "x".repeat(301) })).toEqual({ ok: false, error: "note_too_long" });
  });

  it("settles once: handled only after being handled, never twice", () => {
    expect(checkAlertReview({ ...base, outcome: "resolved", note: "all done" })).toEqual({ ok: false, error: "not_being_handled" });
    expect(checkAlertReview({ ...base, latest: review("acting"), outcome: "resolved", note: "Rolled back" })).toMatchObject({ ok: true, outcome: "resolved" });
    expect(checkAlertReview({ ...base, latest: review("acting"), outcome: "expected", note: "Never mind" })).toEqual({ ok: false, error: "already_checked" });
    expect(checkAlertReview({ ...base, latest: review("expected"), outcome: "acting", note: "Second look" })).toEqual({ ok: false, error: "already_checked" });
    expect(checkAlertReview({ ...base, latest: review("resolved"), outcome: "resolved", note: "Again" })).toEqual({ ok: false, error: "already_checked" });
  });

  it("never lets the person who made the change check it while someone else can", () => {
    expect(checkAlertReview({ ...base, reviewerUserId: "maker", outcome: "expected", note: "It was me" })).toEqual({ ok: false, error: "own_change" });
    expect(checkAlertReview({ ...base, reviewerUserId: "maker", otherAdmins: 0, outcome: "expected", note: "It was me" })).toMatchObject({ ok: true, soleAdmin: true });
    expect(checkAlertReview({ ...base, alert: { actorUserId: null }, reviewerUserId: "maker", outcome: "expected", note: "From a key" })).toMatchObject({ ok: true, soleAdmin: false });
  });

  it("reads checks back from audit events, latest wins, malformed ignored", () => {
    expect(reviewFromEvent({ actorUserId: "u", createdAt: "2027-01-04T10:00:00Z", detailJson: { outcome: "maybe", note: "x" } })).toBeNull();
    expect(reviewFromEvent({ actorUserId: null, createdAt: "2027-01-04T10:00:00Z", detailJson: { outcome: "expected", note: "fine fine" } })).toBeNull();
    const m = latestReviews([
      { subjectId: "a1", actorUserId: "u2", createdAt: "2027-01-04T11:00:00Z", detailJson: { outcome: "resolved", note: "Rolled back" } },
      { subjectId: "a1", actorUserId: "u1", createdAt: "2027-01-04T10:00:00Z", detailJson: { outcome: "acting", note: "On it now" } },
      { subjectId: "a2", actorUserId: "u1", createdAt: "2027-01-04T10:00:00Z", detailJson: { outcome: "expected", note: "Planned", soleAdmin: true } },
    ]);
    expect(m.get("a1")).toMatchObject({ outcome: "resolved", byUserId: "u2" });
    expect(m.get("a2")).toMatchObject({ outcome: "expected", soleAdmin: true });
  });

  it("sums up what is still unchecked, oldest high alerts named", () => {
    const now = new Date("2027-01-05T12:00:00Z");
    const s = alertReviewSummary([
      { severity: "high", occurredAt: "2027-01-04T10:00:00Z", review: null },
      { severity: "high", occurredAt: "2027-01-05T11:00:00Z", review: null },
      { severity: "medium", occurredAt: "2027-01-05T11:00:00Z", review: null },
      { severity: "medium", occurredAt: "2027-01-05T11:00:00Z", review: review("acting") },
      { severity: "high", occurredAt: "2027-01-01T11:00:00Z", review: review("expected") },
    ], now);
    expect(s).toMatchObject({ unchecked: 3, uncheckedHigh: 2, staleHigh: 1, beingHandled: 1 });
    expect(s.line).toBe("3 alerts not checked yet, 2 high. 1 high alert has waited more than 24 hours. 1 being handled.");
    expect(alertReviewSummary([{ severity: "medium", occurredAt: "2027-01-05T11:00:00Z", review: review("expected") }], now).line).toBe("Every alert has been checked.");
    expect(alertReviewSummary([], now).line).toBe("");
  });
});
