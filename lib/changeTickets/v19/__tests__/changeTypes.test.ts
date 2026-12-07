import { describe, expect, it } from "vitest";
import {
  approvalsFor, approveStandard, isStandardApprover, parseChangeType, parseReview, retireStandard, reviewDueAt, reviewEmergency, reviewOwed,
  standardApprover, standardFit, validateEmergency, validateStandardInput, type StandardChangeView,
} from "../changeTypes";
import { TICKET_ERROR_TEXT } from "../ticketKernel";

const H = 3_600_000;
const t0 = new Date("2026-12-08T10:00:00Z");
const template: StandardChangeView = { id: "sc1", name: "Rotate TLS certificate", environmentId: "prod", repositoryFullName: "acme/edge", maxMinutes: 60, state: "active", proposedBy: "u1", approvedBy: "u2" };
const fitting = { environmentId: "prod", repositoryFullName: "acme/edge", windowStart: t0, windowEnd: new Date(t0.getTime() + 45 * 60_000) };
const clear = { freeze: null, outsideWindows: false, overlapping: 0 };

describe("change types", () => {
  it("reads an unknown type as normal", () => {
    expect(parseChangeType("emergency")).toBe("emergency");
    expect(parseChangeType("standard")).toBe("standard");
    expect(parseChangeType("cab")).toBe("normal");
    expect(parseChangeType(undefined)).toBe("normal");
  });

  it("checks what a standard change template says", () => {
    expect(validateStandardInput({ name: "Rotate", environmentId: "prod", maxMinutes: 60 })).toMatchObject({ ok: true, value: { name: "Rotate", maxMinutes: 60, repositoryFullName: null } });
    expect(validateStandardInput({ environmentId: "prod", maxMinutes: 60 })).toEqual({ ok: false, error: "standard_name_required" });
    expect(validateStandardInput({ name: "x".repeat(81), environmentId: "prod", maxMinutes: 60 })).toEqual({ ok: false, error: "standard_name_too_long" });
    expect(validateStandardInput({ name: "Rotate", environmentId: "prod", maxMinutes: 10 })).toEqual({ ok: false, error: "standard_minutes_invalid" });
    expect(validateStandardInput({ name: "Rotate", environmentId: "prod", maxMinutes: 241 })).toEqual({ ok: false, error: "standard_minutes_invalid" });
    expect(validateStandardInput({ name: "Rotate", environmentId: "prod", maxMinutes: 60, repositoryFullName: "not a repo" })).toEqual({ ok: false, error: "repository_invalid" });
    expect(validateStandardInput({ name: "Rotate", maxMinutes: 60 })).toEqual({ ok: false, error: "environment_required" });
  });

  it("needs a second owner or admin to turn a standard change on", () => {
    expect(approveStandard({ state: "proposed", proposedBy: "u1" }, { userId: "u2", isAdmin: true })).toEqual({ ok: true });
    expect(approveStandard({ state: "proposed", proposedBy: "u1" }, { userId: "u1", isAdmin: true })).toEqual({ ok: false, error: "own_standard" });
    expect(approveStandard({ state: "proposed", proposedBy: "u1" }, { userId: "u3", isAdmin: false })).toEqual({ ok: false, error: "admins_only" });
    expect(approveStandard({ state: "active", proposedBy: "u1" }, { userId: "u2", isAdmin: true })).toEqual({ ok: false, error: "standard_not_proposed" });
    expect(retireStandard({ state: "active" }, { isAdmin: true })).toEqual({ ok: true });
    expect(retireStandard({ state: "retired" }, { isAdmin: true })).toEqual({ ok: false, error: "standard_already_retired" });
    expect(retireStandard({ state: "active" }, { isAdmin: false })).toEqual({ ok: false, error: "admins_only" });
  });

  it("approves a fitting standard change and explains every way one doesn't fit", () => {
    expect(standardFit(template, fitting, clear)).toEqual([]);
    expect(standardFit({ ...template, repositoryFullName: null }, { ...fitting, repositoryFullName: null }, clear)).toEqual([]);
    expect(standardFit(template, { ...fitting, repositoryFullName: "ACME/Edge" }, clear)).toEqual([]);
    const misfit = standardFit({ ...template, state: "proposed" }, { environmentId: "staging", repositoryFullName: "acme/api", windowStart: t0, windowEnd: new Date(t0.getTime() + 2 * H) }, { freeze: "Year end", outsideWindows: true, overlapping: 2 });
    expect(misfit).toEqual([
      "\"Rotate TLS certificate\" is still waiting for a second owner or admin to approve it.",
      "\"Rotate TLS certificate\" covers a different environment.",
      "\"Rotate TLS certificate\" only covers acme/edge.",
      "The window is 120 minutes; \"Rotate TLS certificate\" allows at most 60.",
      "The window overlaps a freeze: Year end.",
      "Part of the window is outside this environment's change windows.",
      "2 other changes are booked here at the same time.",
    ]);
    expect(standardFit({ ...template, state: "retired" }, fitting, clear)).toEqual(["\"Rotate TLS certificate\" has been retired."]);
  });

  it("records a standard change approval that names the template, not a person", () => {
    expect(standardApprover("sc1")).toBe("standard:sc1");
    expect(isStandardApprover("standard:sc1")).toBe(true);
    expect(isStandardApprover("u2")).toBe(false);
  });

  it("checks an emergency's reason and window", () => {
    expect(validateEmergency("  Checkout is down  ", t0, new Date(t0.getTime() + H))).toEqual({ ok: true, reason: "Checkout is down" });
    expect(validateEmergency("", t0, new Date(t0.getTime() + H))).toEqual({ ok: false, error: "emergency_reason_required" });
    expect(validateEmergency("x".repeat(1001), t0, new Date(t0.getTime() + H))).toEqual({ ok: false, error: "emergency_reason_too_long" });
    expect(validateEmergency("Down", t0, new Date(t0.getTime() + 7 * H))).toEqual({ ok: false, error: "emergency_window_too_long" });
    expect(approvalsFor("emergency", 2)).toBe(1);
    expect(approvalsFor("normal", 2)).toBe(2);
    expect(approvalsFor("standard", 1)).toBe(1);
  });

  it("owes a review only for an emergency that was deployed, until someone writes it", () => {
    const deployedAt = t0;
    expect(reviewOwed({ changeType: "emergency", review: null, deployedAt })).toBe(true);
    expect(reviewOwed({ changeType: "emergency", review: null, deployedAt: null })).toBe(false);
    expect(reviewOwed({ changeType: "normal", review: null, deployedAt })).toBe(false);
    expect(reviewOwed({ changeType: "emergency", review: { userId: "u2", at: t0.toISOString(), note: "ok" }, deployedAt })).toBe(false);
    expect(reviewDueAt(t0).toISOString()).toBe("2026-12-11T10:00:00.000Z");
  });

  it("lets someone other than the requester, who could approve it, write the review", () => {
    const t = { changeType: "emergency", requestedBy: "u1", review: null, deployedAt: t0 };
    const ok = reviewEmergency(t, " Missing index; added a check to CI. ", { userId: "u2", canApprove: true }, t0);
    expect(ok).toEqual({ ok: true, review: { userId: "u2", at: t0.toISOString(), note: "Missing index; added a check to CI." } });
    expect(reviewEmergency(t, "note", { userId: "u1", canApprove: true }, t0)).toEqual({ ok: false, error: "own_ticket" });
    expect(reviewEmergency(t, "note", { userId: "u3", canApprove: false }, t0)).toEqual({ ok: false, error: "not_an_approver" });
    expect(reviewEmergency(t, "  ", { userId: "u2", canApprove: true }, t0)).toEqual({ ok: false, error: "review_note_required" });
    expect(reviewEmergency({ ...t, deployedAt: null }, "note", { userId: "u2", canApprove: true }, t0)).toEqual({ ok: false, error: "nothing_to_review" });
    expect(reviewEmergency({ ...t, changeType: "normal" }, "note", { userId: "u2", canApprove: true }, t0)).toEqual({ ok: false, error: "not_emergency" });
    expect(reviewEmergency({ ...t, review: { userId: "u2", at: "x", note: "y" } }, "note", { userId: "u3", canApprove: true }, t0)).toEqual({ ok: false, error: "already_reviewed" });
    expect(parseReview({ userId: "u2", at: "x", note: "y" })).toEqual({ userId: "u2", at: "x", note: "y" });
    expect(parseReview({ userId: "u2" })).toBeNull();
  });

  it("has plain words for every new error", () => {
    for (const code of ["standard_name_required", "standard_minutes_invalid", "own_standard", "admins_only", "emergency_reason_required", "emergency_window_too_long", "nothing_to_review", "review_note_required", "already_reviewed"]) {
      expect(TICKET_ERROR_TEXT[code]).toBeTruthy();
    }
  });
});
