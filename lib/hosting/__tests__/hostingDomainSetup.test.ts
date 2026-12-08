import { describe, expect, it } from "vitest";
import { domainNeedsYou, domainSetup, recordName } from "@/lib/hosting/hostingDomainSetup";

const base = { publicIp: "203.0.113.10", ipv4: ["203.0.113.10"], ipv6: [], https: { ok: true, validTo: "2027-03-01T00:00:00Z" }, siblings: [] as string[] };

describe("recordName", () => {
  it("uses @ for a bare domain and the leading labels for a subdomain", () => {
    expect(recordName("example.com")).toEqual({ zone: "example.com", name: "@" });
    expect(recordName("app.example.com")).toEqual({ zone: "example.com", name: "app" });
    expect(recordName("api.eu.example.com")).toEqual({ zone: "example.com", name: "api.eu" });
  });

  it("knows common two-label suffixes", () => {
    expect(recordName("example.co.uk")).toEqual({ zone: "example.co.uk", name: "@" });
    expect(recordName("www.shop.com.au")).toEqual({ zone: "shop.com.au", name: "www" });
  });
});

describe("domainSetup", () => {
  it("waits for the server's address before naming a record", () => {
    const s = domainSetup({ ...base, domain: "app.example.com", publicIp: null });
    expect(s.step).toBe("waiting_server");
    expect(s.records).toEqual([]);
  });

  it("asks for an A record when the domain has no address", () => {
    const s = domainSetup({ ...base, domain: "app.example.com", ipv4: [] });
    expect(s.step).toBe("add_record");
    expect(s.records).toEqual([{ type: "A", name: "app", value: "203.0.113.10", action: "add", now: [] }]);
    expect(domainNeedsYou(s.step)).toBe(true);
  });

  it("says where the domain points today and asks to change it", () => {
    const s = domainSetup({ ...base, domain: "app.example.com", ipv4: ["76.76.21.21"] });
    expect(s.step).toBe("fix_record");
    expect(s.headline).toBe("Points at 76.76.21.21, not this server");
    expect(s.records[0]).toMatchObject({ action: "change", now: ["76.76.21.21"], value: "203.0.113.10" });
  });

  it("flags a second A record that splits traffic", () => {
    const s = domainSetup({ ...base, domain: "app.example.com", ipv4: ["203.0.113.10", "198.51.100.7"] });
    expect(s.step).toBe("fix_record");
    expect(s.headline).toBe("Also points at 198.51.100.7");
  });

  it("asks to remove a stray IPv6 record", () => {
    const s = domainSetup({ ...base, domain: "example.com", ipv6: ["2001:db8::1"] });
    expect(s.step).toBe("remove_ipv6");
    expect(s.records).toEqual([{ type: "AAAA", name: "@", value: "2001:db8::1", action: "remove", now: ["2001:db8::1"] }]);
  });

  it("doesn't guess when the lookup didn't answer", () => {
    const s = domainSetup({ ...base, domain: "app.example.com", ipv4: null });
    expect(s.step).toBe("dns_unknown");
    expect(s.tone).toBe("idle");
    expect(domainNeedsYou(s.step)).toBe(false);
  });

  it("moves to HTTPS once DNS is right", () => {
    expect(domainSetup({ ...base, domain: "app.example.com", https: null }).step).toBe("waiting_https");
    const failed = domainSetup({ ...base, domain: "app.example.com", https: { ok: false, error: "too many certificates already issued" } });
    expect(failed.step).toBe("https_failed");
    expect(failed.detail).toContain("too many certificates");
    const ready = domainSetup({ ...base, domain: "app.example.com" });
    expect(ready.step).toBe("ready");
    expect(ready.detail).toContain("2027-03-01");
  });

  it("offers the www or bare partner only when the environment lacks it", () => {
    expect(domainSetup({ ...base, domain: "example.com", siblings: ["example.com"] }).partner).toBe("www.example.com");
    expect(domainSetup({ ...base, domain: "example.com", siblings: ["example.com", "www.example.com"] }).partner).toBeNull();
    expect(domainSetup({ ...base, domain: "www.example.com", siblings: ["www.example.com"] }).partner).toBe("example.com");
    expect(domainSetup({ ...base, domain: "app.example.com", siblings: [] }).partner).toBeNull();
  });
});
