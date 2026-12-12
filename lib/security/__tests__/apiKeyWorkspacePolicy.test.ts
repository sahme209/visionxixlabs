import { describe, expect, it } from "vitest";
import { NO_API_KEY_POLICY, capExpiry, checkKeyAgainstPolicy, keysOutsidePolicy, outsidePolicyLine, parsePolicyInput, policyDefaultDays, policyExpiryChoices, policyLoosened, policySentence } from "../apiKeyWorkspacePolicy";

const DAY = 86_400_000;
const now = new Date("2026-12-12T10:00:00Z");

describe("workspace API key policy", () => {
  it("reads maxDays 1–90 (90 means V19's own limit) and refuses anything else", () => {
    expect(parsePolicyInput({ maxDays: 14, requireCidrsLive: true })).toEqual({ ok: true, policy: { maxDays: 14, requireCidrsLive: true } });
    expect(parsePolicyInput({ maxDays: 90 })).toEqual({ ok: true, policy: { maxDays: null, requireCidrsLive: false } });
    expect(parsePolicyInput({ maxDays: null, requireCidrsLive: "yes" })).toEqual({ ok: true, policy: NO_API_KEY_POLICY });
    for (const bad of [0, 91, 7.5, "7"]) expect(parsePolicyInput({ maxDays: bad })).toEqual({ ok: false, error: "max_days_invalid" });
  });

  it("refuses keys that outlive it, and live keys without IP ranges when asked", () => {
    const p = { maxDays: 14, requireCidrsLive: true };
    expect(checkKeyAgainstPolicy(p, { days: 30, env: "live", cidrs: ["203.0.113.0/24"] })).toEqual({ ok: false, error: "expiry_over_workspace_limit" });
    expect(checkKeyAgainstPolicy(p, { days: null, env: "test", cidrs: [] })).toEqual({ ok: false, error: "expiry_over_workspace_limit" });
    expect(checkKeyAgainstPolicy(p, { days: 14, env: "live", cidrs: [] })).toEqual({ ok: false, error: "ip_ranges_required" });
    expect(checkKeyAgainstPolicy(p, { days: 14, env: "test", cidrs: [] })).toEqual({ ok: true });
    expect(checkKeyAgainstPolicy(NO_API_KEY_POLICY, { days: null, env: "live", cidrs: [] })).toEqual({ ok: true });
  });

  it("defaults, choices and rotation caps follow the limit", () => {
    expect(policyDefaultDays(NO_API_KEY_POLICY)).toBe(30);
    expect(policyDefaultDays({ maxDays: 7, requireCidrsLive: false })).toBe(7);
    expect(policyExpiryChoices({ maxDays: 14, requireCidrsLive: false })).toEqual([7, 14]);
    expect(policyExpiryChoices({ maxDays: 60, requireCidrsLive: false })).toEqual([7, 30, 60]);
    expect(capExpiry(new Date(now.getTime() + 90 * DAY), { maxDays: 7, requireCidrsLive: false }, now).getTime()).toBe(now.getTime() + 7 * DAY);
    expect(capExpiry(new Date(now.getTime() + 3 * DAY), { maxDays: 7, requireCidrsLive: false }, now).getTime()).toBe(now.getTime() + 3 * DAY);
  });

  it("calls a longer limit or dropping IP ranges a loosening", () => {
    expect(policyLoosened({ maxDays: 7, requireCidrsLive: false }, { maxDays: 30, requireCidrsLive: false })).toBe(true);
    expect(policyLoosened({ maxDays: 7, requireCidrsLive: true }, { maxDays: 7, requireCidrsLive: false })).toBe(true);
    expect(policyLoosened(NO_API_KEY_POLICY, { maxDays: 30, requireCidrsLive: true })).toBe(false);
    expect(policySentence({ maxDays: 1, requireCidrsLive: true })).toBe("New keys last at most 1 day, and every live key names the addresses it's used from.");
  });

  it("lists working keys a new key couldn't be today, never ended ones", () => {
    const key = (id: string, days: number | null, env = "live", cidrs: string[] = []) => ({ id, name: id, env, createdAt: new Date(now.getTime() - DAY), expiresAt: days === null ? null : new Date(now.getTime() - DAY + days * DAY), revokedAt: null, allowedCidrs: cidrs });
    const out = keysOutsidePolicy({ maxDays: 14, requireCidrsLive: true }, [
      key("long", 30, "live", ["203.0.113.0/24"]), key("open", 14), key("forever", null), key("fine", 14, "live", ["198.51.100.0/24"]), key("test", 7, "test"),
      { ...key("gone", 30), revokedAt: now },
    ], now);
    expect(out).toEqual([{ id: "long", name: "long", reasons: ["lasts_longer"] }, { id: "open", name: "open", reasons: ["no_ip_ranges"] }, { id: "forever", name: "forever", reasons: ["lasts_longer", "no_ip_ranges"] }]);
    expect(outsidePolicyLine(out)).toBe("3 working keys don't follow this policy: long (lasts longer), open (no IP ranges), forever (lasts longer and no IP ranges). They keep working: rotate them to shorten them, or set the addresses they're used from.");
    expect(outsidePolicyLine([])).toBeNull();
  });
});
