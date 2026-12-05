import { describe, expect, it } from "vitest";
import {
  BREAK_GLASS_MAX_MINUTES, DEFAULT_POLICY, PENDING_LAPSE_MS, checkDecision, decideElevationRequest, effectiveRole, effectiveStatus, needsReview, normalizePolicy,
  privilegedAccessErrorText, type PrivilegedAccessPolicyView,
} from "../privilegedAccess";

const now = new Date("2026-12-05T10:00:00Z");
const on: PrivilegedAccessPolicyView = { enabled: true, maxMinutes: 240, allowedRoles: ["admin", "operator", "security_reviewer"], breakGlass: true, requireTicket: false };
const ok = { role: "operator", minutes: 60, reason: "Roll back payments after incident" };

describe("decideElevationRequest", () => {
  it("is off until the workspace turns it on", () => {
    expect(decideElevationRequest(DEFAULT_POLICY, "read_only", ok)).toEqual({ ok: false, error: "privileged_access_disabled" });
  });
  it("accepts a valid request and normalizes the reason", () => {
    const d = decideElevationRequest(on, "read_only", { ...ok, reason: "  Roll back   payments  now ", ticket: " CHG-1 " });
    expect(d).toEqual({ ok: true, role: "operator", minutes: 60, reason: "Roll back payments now", ticket: "CHG-1", breakGlass: false });
  });
  it("refuses owners and admins, roles not allowed, and roles that are not higher", () => {
    expect(decideElevationRequest(on, "owner", ok)).toMatchObject({ error: "already_privileged" });
    expect(decideElevationRequest(on, "admin", ok)).toMatchObject({ error: "already_privileged" });
    expect(decideElevationRequest(on, "read_only", { ...ok, role: "finance_viewer" })).toMatchObject({ error: "role_not_allowed" });
    expect(decideElevationRequest(on, "read_only", { ...ok, role: "owner" })).toMatchObject({ error: "role_not_allowed" });
    expect(decideElevationRequest(on, "operator", ok)).toMatchObject({ error: "role_not_higher" });
    expect(decideElevationRequest(on, "operator", { ...ok, role: "security_reviewer" })).toMatchObject({ error: "role_not_higher" });
  });
  it("bounds the duration and caps break-glass at 60 minutes", () => {
    expect(decideElevationRequest(on, "read_only", { ...ok, minutes: 10 })).toMatchObject({ error: "invalid_duration" });
    expect(decideElevationRequest(on, "read_only", { ...ok, minutes: 241 })).toMatchObject({ error: "invalid_duration" });
    expect(decideElevationRequest(on, "read_only", { ...ok, minutes: 30.5 })).toMatchObject({ error: "invalid_duration" });
    expect(decideElevationRequest(on, "read_only", { ...ok, minutes: "60" })).toMatchObject({ error: "invalid_duration" });
    expect(decideElevationRequest(on, "read_only", { ...ok, minutes: BREAK_GLASS_MAX_MINUTES + 15, breakGlass: true })).toMatchObject({ error: "invalid_duration" });
    expect(decideElevationRequest(on, "read_only", { ...ok, minutes: 60, breakGlass: true })).toMatchObject({ ok: true, breakGlass: true });
    expect(decideElevationRequest({ ...on, breakGlass: false }, "read_only", { ...ok, breakGlass: true })).toMatchObject({ error: "break_glass_disabled" });
  });
  it("requires a reason, and a ticket when the policy says so", () => {
    expect(decideElevationRequest(on, "read_only", { ...ok, reason: "short" })).toMatchObject({ error: "reason_required" });
    expect(decideElevationRequest({ ...on, requireTicket: true }, "read_only", ok)).toMatchObject({ error: "ticket_required" });
  });
});

describe("normalizePolicy", () => {
  it("validates bounds and roles, keeping a stable role order", () => {
    expect(normalizePolicy({ maxMinutes: 5 })).toMatchObject({ error: "invalid_max_minutes" });
    expect(normalizePolicy({ maxMinutes: 2000 })).toMatchObject({ error: "invalid_max_minutes" });
    expect(normalizePolicy({ allowedRoles: [] })).toMatchObject({ error: "invalid_roles" });
    expect(normalizePolicy({ allowedRoles: ["owner" as never] })).toMatchObject({ error: "invalid_roles" });
    expect(normalizePolicy({ enabled: true, allowedRoles: ["finance_viewer", "admin"] })).toEqual({ ok: true, policy: { enabled: true, maxMinutes: 240, allowedRoles: ["admin", "finance_viewer"], breakGlass: false, requireTicket: false } });
  });
});

describe("status, decisions and effective role", () => {
  const grant = { status: "pending", userId: "u1", role: "operator", breakGlass: false, requestedAt: new Date(now.getTime() - 60_000), expiresAt: null };
  it("derives expired and lapsed from time", () => {
    expect(effectiveStatus({ status: "active", requestedAt: now, expiresAt: new Date(now.getTime() - 1) }, now)).toBe("expired");
    expect(effectiveStatus({ status: "active", requestedAt: now, expiresAt: new Date(now.getTime() + 1) }, now)).toBe("active");
    expect(effectiveStatus({ status: "pending", requestedAt: new Date(now.getTime() - PENDING_LAPSE_MS), expiresAt: null }, now)).toBe("lapsed");
    expect(effectiveStatus({ status: "weird", requestedAt: now, expiresAt: null }, now)).toBe("revoked");
  });
  it("refuses self-approval, non-admins, admin approvals by admins, decided requests and bad durations", () => {
    expect(checkDecision(grant, { userId: "u1", role: "owner" }, now, on)).toMatchObject({ error: "self_approval_refused" });
    expect(checkDecision(grant, { userId: "u2", role: "operator" }, now, on)).toMatchObject({ error: "approver_not_admin" });
    expect(checkDecision({ ...grant, role: "admin" }, { userId: "u2", role: "admin" }, now, on)).toMatchObject({ error: "approver_not_admin" });
    expect(checkDecision({ ...grant, role: "admin" }, { userId: "u2", role: "owner" }, now, on)).toEqual({ ok: true });
    expect(checkDecision({ ...grant, status: "denied" }, { userId: "u2", role: "owner" }, now, on)).toMatchObject({ error: "not_pending" });
    expect(checkDecision(grant, { userId: "u2", role: "admin" }, now, on, 500)).toMatchObject({ error: "invalid_duration" });
    expect(checkDecision(grant, { userId: "u2", role: "admin" }, now, on, 30)).toEqual({ ok: true });
  });
  it("elevates only while a higher grant is active", () => {
    const active = { status: "active", role: "admin", requestedAt: now, expiresAt: new Date(now.getTime() + 60_000) };
    expect(effectiveRole("operator", active, now)).toBe("admin");
    expect(effectiveRole("operator", { ...active, expiresAt: new Date(now.getTime() - 1) }, now)).toBe("operator");
    expect(effectiveRole("operator", { ...active, role: "finance_viewer" }, now)).toBe("operator");
    expect(effectiveRole("operator", { ...active, role: "owner" }, now)).toBe("operator");
    expect(effectiveRole("operator", null, now)).toBe("operator");
    expect(effectiveRole(null, active, now)).toBeNull();
  });
  it("flags unreviewed break-glass use", () => {
    expect(needsReview({ breakGlass: true, status: "expired", reviewedAt: null })).toBe(true);
    expect(needsReview({ breakGlass: true, status: "active", reviewedAt: now })).toBe(false);
    expect(needsReview({ breakGlass: false, status: "active", reviewedAt: null })).toBe(false);
  });
  it("has plain text for every error", () => {
    for (const code of ["privileged_access_disabled", "self_approval_refused", "not_pending", "request_already_open", "not_reviewable"]) expect(privilegedAccessErrorText(code)).not.toMatch(/unavailable right now/);
    expect(privilegedAccessErrorText("nope")).toMatch(/unavailable/);
  });
});
