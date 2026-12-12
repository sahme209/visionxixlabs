import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: vi.fn(), cookies: vi.fn() }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: vi.fn() }));
vi.mock("@/lib/security/durableRateLimit", () => ({ allowAttempt: vi.fn(async () => true) }));
vi.mock("@/lib/security/auditLog", () => ({ logAudit: vi.fn() }));
vi.mock("../unlockFloor.server", () => ({ readUnlockFloor: vi.fn(async () => 0) }));
vi.mock("@/lib/supportAgent/tools.server", () => ({ sendSupportEmail: vi.fn(async () => true) }));

import { decideBackOfficeAccess } from "../backOfficeGate.server";
import { backOfficeSigningKey, mintEntryToken, mintStepUpToken } from "../backOfficeKernel";

const env = { NEXTAUTH_SECRET: "a-long-test-nextauth-secret-value-123" };
const key = backOfficeSigningKey(env)!;
const now = Date.UTC(2026, 11, 7, 1);
const UA = "Mozilla/5.0 test";
const owner = "owner@example.com";
const isOwner = (e: string) => e === owner;
const entry = mintEntryToken(key, now);
const stepUp = mintStepUpToken(key, { email: owner, userAgent: UA, method: "passkey", nowMs: now, minutes: 30 });
const facts = (extra: Partial<{ ip: string | null; entryCookie: string; stepUpCookie: string }> = {}) => ({ ip: "203.0.113.5", userAgent: UA, secure: true, entryCookie: entry, ...extra });
const decide = (over: Partial<Parameters<typeof decideBackOfficeAccess>[0]> = {}) =>
  decideBackOfficeAccess({ facts: facts({ stepUpCookie: stepUp }), env, nowMs: now, rateAllowed: true, signedInEmail: owner, isOwner, requireStepUp: true, ...over });

describe("back office gate", () => {
  it("ends unlocks at or below the floor set by Lock every browser, and keeps newer ones", () => {
    const exp = Math.floor(now / 1000) + 30 * 60;
    expect(decide({ unlockFloor: exp })).toEqual({ ok: false, reason: "step_up", email: owner });
    expect(decide({ unlockFloor: exp - 1 }).ok).toBe(true);
    // The browser that removed a passkey gets an unlock minted a second ahead, above the floor.
    const kept = mintStepUpToken(key, { email: owner, userAgent: UA, method: "passkey", nowMs: now + 1000, minutes: 30 });
    expect(decide({ unlockFloor: exp, facts: facts({ stepUpCookie: kept }) }).ok).toBe(true);
  });

  it("treats every unlock as ended when the floor can't be read", () => {
    expect(decide({ unlockFloor: "unknown" })).toEqual({ ok: false, reason: "step_up", email: owner });
    expect(decide({ unlockFloor: "unknown", requireStepUp: false })).toEqual({ ok: true, email: owner, stepUp: null });
  });

  it("lets the unlocked owner in", () => {
    expect(decide()).toEqual({ ok: true, email: owner, stepUp: { method: "passkey", expiresAtMs: expect.any(Number) } });
  });

  it("hides itself from anyone without the entrance, from other networks and from non-owners", () => {
    expect(decide({ facts: facts({ entryCookie: "" }) })).toEqual({ ok: false, reason: "hidden" });
    expect(decide({ env: { ...env, BACK_OFFICE_IP_ALLOWLIST: "198.51.100.0/24" } })).toEqual({ ok: false, reason: "hidden" });
    expect(decide({ env: { ...env, BACK_OFFICE_IP_ALLOWLIST: "203.0.113.0/24" } }).ok).toBe(true);
    expect(decide({ env: { ...env, BACK_OFFICE_IP_ALLOWLIST: "not an address" } })).toEqual({ ok: false, reason: "hidden" });
    expect(decide({ signedInEmail: "intruder@example.com" })).toEqual({ ok: false, reason: "hidden", email: "intruder@example.com" });
  });

  it("asks a signed-out visitor to sign in and a locked owner to unlock", () => {
    expect(decide({ signedInEmail: null })).toEqual({ ok: false, reason: "sign_in" });
    expect(decide({ facts: facts() })).toEqual({ ok: false, reason: "step_up", email: owner });
    expect(decide({ facts: facts(), requireStepUp: false })).toEqual({ ok: true, email: owner, stepUp: null });
    expect(decide({ nowMs: now + 31 * 60 * 1000 })).toEqual({ ok: false, reason: "step_up", email: owner });
  });

  it("stops at the rate limit", () => {
    expect(decide({ rateAllowed: false })).toEqual({ ok: false, reason: "rate_limited" });
  });
});
