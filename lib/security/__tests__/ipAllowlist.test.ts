import { describe, expect, it } from "vitest";
import { ipAllowed, parseAllowedCidrs } from "../ipAllowlist";

describe("API key IP allowlist", () => {
  it("parses lists and strings, normalizes bare addresses and drops duplicates", () => {
    expect(parseAllowedCidrs("203.0.113.0/24, 198.51.100.7\n2001:DB8::/48 203.0.113.0/24")).toEqual({ ok: true, cidrs: ["203.0.113.0/24", "198.51.100.7/32", "2001:db8::/48"] });
    expect(parseAllowedCidrs(undefined)).toEqual({ ok: true, cidrs: [] });
    expect(parseAllowedCidrs("")).toEqual({ ok: true, cidrs: [] });
  });
  it("refuses malformed, overly broad and too many ranges", () => {
    expect(parseAllowedCidrs("example.com")).toMatchObject({ ok: false, entry: "example.com" });
    expect(parseAllowedCidrs("10.0.0.0/33").ok).toBe(false);
    expect(parseAllowedCidrs("0.0.0.0/0").ok).toBe(false);
    expect(parseAllowedCidrs("::/0").ok).toBe(false);
    expect(parseAllowedCidrs([1]).ok).toBe(false);
    expect(parseAllowedCidrs(Array.from({ length: 21 }, (_, i) => `10.0.${i}.0/24`)).ok).toBe(false);
  });
  it("allows any address when no ranges are set", () => {
    expect(ipAllowed([], null)).toBe(true);
    expect(ipAllowed([], "8.8.8.8")).toBe(true);
  });
  it("matches IPv4, IPv4-mapped IPv6 and IPv6 sources inside the ranges only", () => {
    const cidrs = ["203.0.113.0/24", "2001:db8::/48"];
    expect(ipAllowed(cidrs, "203.0.113.9")).toBe(true);
    expect(ipAllowed(cidrs, "::ffff:203.0.113.9")).toBe(true);
    expect(ipAllowed(cidrs, "2001:db8:0:1::5")).toBe(true);
    expect(ipAllowed(cidrs, "203.0.114.1")).toBe(false);
    expect(ipAllowed(cidrs, "2001:db9::1")).toBe(false);
  });
  it("refuses a restricted key when the source IP is missing or garbage", () => {
    expect(ipAllowed(["203.0.113.0/24"], null)).toBe(false);
    expect(ipAllowed(["203.0.113.0/24"], "unknown")).toBe(false);
  });
});
