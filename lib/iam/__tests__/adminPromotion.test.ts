import { describe, expect, it } from "vitest";
import { decideRefusal, expiresAtFrom, isAdminPromotion, needsSecondPerson, stillApplies, waitingLine, withdrawRefusal, type PromotionRequest } from "../adminPromotion";

const now = new Date("2026-12-12T12:00:00Z");
const req: PromotionRequest = { id: "p1", membershipId: "m1", userId: "u-target", fromRole: "operator", toRole: "admin", requestedBy: "u-asker", status: "pending", expiresAt: expiresAtFrom(now) };

describe("admin promotion rules", () => {
  it("only a move up to admin counts", () => {
    expect(isAdminPromotion("operator", "admin")).toBe(true);
    expect(isAdminPromotion("admin", "admin")).toBe(false);
    expect(isAdminPromotion("admin", "operator")).toBe(false);
    expect(isAdminPromotion("read_only", "operator")).toBe(false);
  });
  it("a sole admin promotes directly; otherwise a second person is needed", () => {
    expect(needsSecondPerson("operator", "admin", 0)).toBe(false);
    expect(needsSecondPerson("operator", "admin", 1)).toBe(true);
    expect(needsSecondPerson("operator", "read_only", 3)).toBe(false);
  });
  it("refuses the asker, the target, non-admins, expired and decided requests", () => {
    const admin = (userId: string) => ({ userId, role: "admin", accepted: true });
    expect(decideRefusal(req, admin("u-other"), "", now)).toBeNull();
    expect(decideRefusal(req, admin("u-asker"), "", now)).toBe("own_request");
    expect(decideRefusal(req, admin("u-target"), "", now)).toBe("own_promotion");
    expect(decideRefusal(req, { userId: "x", role: "operator", accepted: true }, "", now)).toBe("not_owner_or_admin");
    expect(decideRefusal(req, { userId: "x", role: "owner", accepted: false }, "", now)).toBe("not_owner_or_admin");
    expect(decideRefusal(req, admin("x"), "", new Date(now.getTime() + 73 * 3_600_000))).toBe("expired");
    expect(decideRefusal({ ...req, status: "approved" }, admin("x"), "", now)).toBe("not_pending");
    expect(decideRefusal(req, admin("x"), "a".repeat(301), now)).toBe("note_too_long");
  });
  it("withdraw by asker or admin only", () => {
    expect(withdrawRefusal(req, { userId: "u-asker", role: "operator" })).toBeNull();
    expect(withdrawRefusal(req, { userId: "z", role: "owner" })).toBeNull();
    expect(withdrawRefusal(req, { userId: "z", role: "operator" })).toBe("not_allowed");
    expect(withdrawRefusal({ ...req, status: "rejected" }, { userId: "u-asker", role: null })).toBe("not_pending");
  });
  it("a stale request never applies", () => {
    expect(stillApplies(req, { role: "operator", accepted: true })).toBe(true);
    expect(stillApplies(req, { role: "read_only", accepted: true })).toBe(false);
    expect(stillApplies(req, null)).toBe(false);
  });
  it("says who asked and the time left", () => {
    expect(waitingLine({ personLabel: "Dana", askedByLabel: "Sam", expiresAt: req.expiresAt }, now)).toBe("Sam asked to make Dana an admin. Waits for a second owner or admin, 72 h left.");
  });
});
