import { describe, expect, it } from "vitest";
import { isNonPublicAddress } from "../publicAddress";

describe("isNonPublicAddress special-use ranges", () => {
  it.each(["198.18.0.1", "198.19.255.1", "192.0.0.1", "192.0.2.10", "198.51.100.7", "203.0.113.9", "192.88.99.1", "2001:db8::1", "2001:0:4136:e378::1", "100::1"])("blocks %s", (ip) => expect(isNonPublicAddress(ip)).toBe(true));
  it.each(["8.8.8.8", "198.20.0.1", "192.0.3.1", "203.0.114.1", "2606:4700::1111"])("allows %s", (ip) => expect(isNonPublicAddress(ip)).toBe(false));
});
