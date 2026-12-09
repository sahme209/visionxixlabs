import { describe, expect, it } from "vitest";
import { addressesShutOut, keySources, keySourcesLine, plainIp, SOURCE_MIN_CALLS } from "../keySources";
import { ipAllowed } from "../ipAllowlist";

const DAY = 86_400_000;
const now = Date.parse("2026-12-09T12:00:00Z");
const at = (daysAgo: number) => new Date(now - daysAgo * DAY).toISOString();
const call = (ip: string, count: number, first: number, last: number) => ({ ip, count, firstAt: at(first), lastAt: at(last) });

describe("keySources", () => {
  it("suggests exactly the addresses of a steady caller", () => {
    const s = keySources({ allowedCidrs: [], calls: [call("203.0.113.4", 30, 20, 1), call("198.51.100.7", 5, 12, 3)], now });
    expect(s.suggestion).toEqual(["198.51.100.7/32", "203.0.113.4/32"]);
    expect(s.addresses[0].ip).toBe("203.0.113.4");
    expect(keySourcesLine(s)).toBe("Called from 203.0.113.4 and 198.51.100.7 in the last 30 days.");
  });

  it("merges IPv4-mapped IPv6 with plain IPv4 and drops junk", () => {
    expect(plainIp("::ffff:203.0.113.4")).toBe("203.0.113.4");
    expect(plainIp("not-an-ip")).toBeNull();
    const s = keySources({ allowedCidrs: [], calls: [call("::ffff:203.0.113.4", 15, 20, 2), call("203.0.113.4", 15, 10, 1), call("garbage", 99, 20, 1)], now });
    expect(s.addresses).toHaveLength(1);
    expect(s.calls).toBe(30);
    expect(s.suggestion).toEqual(["203.0.113.4/32"]);
  });

  it("never suggests for many addresses, little use, a short history or a key that already has a list", () => {
    const many = Array.from({ length: 6 }, (_, i) => call(`203.0.113.${i + 1}`, 10, 20, 1));
    const m = keySources({ allowedCidrs: [], calls: many, now });
    expect(m.reason).toBe("many_addresses");
    expect(keySourcesLine(m)).toContain("6 different addresses");
    expect(keySources({ allowedCidrs: [], calls: [call("203.0.113.4", SOURCE_MIN_CALLS - 1, 20, 1)], now }).reason).toBe("too_few_calls");
    expect(keySources({ allowedCidrs: [], calls: [call("203.0.113.4", 50, 3, 1)], now }).reason).toBe("too_short");
    const r = keySources({ allowedCidrs: ["203.0.113.0/24"], calls: [call("203.0.113.4", 50, 20, 1)], now });
    expect(r.suggestion).toBeNull();
    expect(r.reason).toBe("restricted");
  });

  it("says nothing was recorded rather than inventing callers", () => {
    const s = keySources({ allowedCidrs: [], calls: [], now });
    expect(s.suggestion).toBeNull();
    expect(keySourcesLine(s)).toBe("No call in the last 30 days has a recorded address yet.");
  });

  it("names recent callers a list would shut out, ignoring older ones", () => {
    const calls = [call("203.0.113.4", 10, 20, 1), call("198.51.100.7", 3, 20, 2), call("192.0.2.9", 3, 25, 20)];
    expect(addressesShutOut(["203.0.113.4/32"], calls, now, ipAllowed)).toEqual(["198.51.100.7"]);
    expect(addressesShutOut(["203.0.113.0/24", "198.51.100.0/24"], calls, now, ipAllowed)).toEqual([]);
    expect(addressesShutOut([], calls, now, ipAllowed)).toEqual([]);
  });
});
