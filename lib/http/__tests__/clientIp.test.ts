import { afterEach, expect, it } from "vitest";
import { clientIp } from "../clientIp";

const req = (h: Record<string, string>) => ({ headers: { get: (n: string) => h[n] ?? null } });
const env = { ...process.env };
afterEach(() => { process.env = { ...env }; });

it("trusts the first entry on Vercel, which overwrites the header", () => {
  process.env.VERCEL = "1";
  expect(clientIp(req({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }))).toBe("203.0.113.9");
});

it("reads the address added by the nearest trusted proxy elsewhere, so a spoofed prefix is ignored", () => {
  delete process.env.VERCEL; delete process.env.V19_TRUSTED_PROXY_HOPS;
  expect(clientIp(req({ "x-forwarded-for": "203.0.113.50, 198.51.100.7" }))).toBe("198.51.100.7");
  process.env.V19_TRUSTED_PROXY_HOPS = "2";
  expect(clientIp(req({ "x-forwarded-for": "spoof, 198.51.100.7, 10.0.0.2" }))).toBe("198.51.100.7");
  process.env.V19_TRUSTED_PROXY_HOPS = "0";
  expect(clientIp(req({ "x-forwarded-for": "203.0.113.50", "x-real-ip": "192.0.2.4" }))).toBe("192.0.2.4");
});
