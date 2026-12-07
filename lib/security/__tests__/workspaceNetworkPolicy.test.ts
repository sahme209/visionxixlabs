import { describe, expect, it } from "vitest";
import { checkNetworkPolicyInput, decideNetworkAccess, networkPolicySummary, readStoredNetworkPolicy, MAX_NETWORK_ENTRIES } from "../workspaceNetworkPolicy";

const office = { cidr: "203.0.113.0/24", label: "Office" };

describe("checkNetworkPolicyInput", () => {
  it("normalizes entries, trims labels and drops duplicates", () => {
    const r = checkNetworkPolicyInput({ mode: "monitor", entries: [{ cidr: " 203.0.113.0/24 ", label: "  Office   HQ " }, "203.0.113.0/24", "2001:DB8::1"] }, null);
    expect(r).toEqual({ ok: true, policy: { mode: "monitor", applyToApiKeys: false, entries: [{ cidr: "203.0.113.0/24", label: "Office HQ" }, { cidr: "2001:db8::1/128", label: "" }] } });
  });
  it("refuses bad modes, bad addresses and too many entries", () => {
    expect(checkNetworkPolicyInput({ mode: "strict", entries: [office] }, null)).toMatchObject({ ok: false, error: "invalid_mode" });
    expect(checkNetworkPolicyInput({ mode: "monitor", entries: ["not-an-ip"] }, null)).toMatchObject({ ok: false, error: "invalid_entries", entry: "not-an-ip" });
    expect(checkNetworkPolicyInput({ mode: "monitor", entries: ["10.0.0.0/4"] }, null)).toMatchObject({ ok: false, error: "invalid_entries" });
    expect(checkNetworkPolicyInput({ mode: "monitor", entries: "203.0.113.0/24" }, null)).toMatchObject({ ok: false, error: "invalid_entries" });
    const many = Array.from({ length: MAX_NETWORK_ENTRIES + 1 }, (_, i) => `10.0.${i}.0/24`);
    expect(checkNetworkPolicyInput({ mode: "monitor", entries: many }, null)).toMatchObject({ ok: false, error: "too_many_entries" });
  });
  it("needs at least one network unless off", () => {
    expect(checkNetworkPolicyInput({ mode: "monitor", entries: [] }, null)).toMatchObject({ ok: false, error: "entries_required" });
    expect(checkNetworkPolicyInput({ mode: "off" }, null)).toMatchObject({ ok: true });
  });
  it("won't enforce a list that would lock the owner out", () => {
    expect(checkNetworkPolicyInput({ mode: "enforce", entries: [office] }, "198.51.100.9")).toMatchObject({ ok: false, error: "would_lock_you_out" });
    expect(checkNetworkPolicyInput({ mode: "enforce", entries: [office] }, null)).toMatchObject({ ok: false, error: "current_ip_unknown" });
    expect(checkNetworkPolicyInput({ mode: "enforce", entries: [office], applyToApiKeys: true }, "203.0.113.40")).toMatchObject({ ok: true, policy: { applyToApiKeys: true } });
    expect(checkNetworkPolicyInput({ mode: "enforce", entries: [office] }, "::ffff:203.0.113.40")).toMatchObject({ ok: true });
  });
});

describe("decideNetworkAccess", () => {
  const enforce = { mode: "enforce" as const, entries: [office], applyToApiKeys: false };
  it("allows inside, blocks outside, observes in monitor", () => {
    expect(decideNetworkAccess(enforce, "203.0.113.5", "browser")).toBe("allow");
    expect(decideNetworkAccess(enforce, "198.51.100.1", "desktop")).toBe("block");
    expect(decideNetworkAccess(enforce, null, "browser")).toBe("block");
    expect(decideNetworkAccess({ ...enforce, mode: "monitor" }, "198.51.100.1", "browser")).toBe("observe");
  });
  it("leaves API keys alone unless they are included", () => {
    expect(decideNetworkAccess(enforce, "198.51.100.1", "api_key")).toBe("allow");
    expect(decideNetworkAccess({ ...enforce, applyToApiKeys: true }, "198.51.100.1", "api_key")).toBe("block");
  });
  it("allows with no policy or mode off", () => {
    expect(decideNetworkAccess(null, "198.51.100.1", "browser")).toBe("allow");
    expect(decideNetworkAccess({ ...enforce, mode: "off" }, "198.51.100.1", "browser")).toBe("allow");
  });
});

describe("stored rows and summary", () => {
  it("reads malformed rows as off", () => {
    expect(readStoredNetworkPolicy({ mode: "bogus", entries: [{ nope: 1 }, office], applyToApiKeys: "yes" })).toEqual({ mode: "off", entries: [office], applyToApiKeys: false });
    expect(readStoredNetworkPolicy(null)).toBeNull();
  });
  it("describes the policy in plain words", () => {
    expect(networkPolicySummary(null)).toBe("Any network can open this workspace.");
    expect(networkPolicySummary({ mode: "monitor", entries: [office], applyToApiKeys: false })).toBe("Monitoring the cockpit and the desktop app against 1 allowed network. Nobody is blocked yet.");
    expect(networkPolicySummary({ mode: "enforce", entries: [office, office], applyToApiKeys: true })).toBe("Only the 2 allowed networks can open the cockpit, the desktop app and API keys.");
  });
});
