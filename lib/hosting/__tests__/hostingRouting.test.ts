import { describe, expect, it } from "vitest";
import { agentRouting, describeRouting, headerOk, ipRuleOk, protectedSlot, redirectOk, rewriteOk, rewriteSite, routingOf, validateRouting } from "../hostingRouting";

describe("rewrites", () => {
  it("serves another path of the app or a named public https site", () => {
    expect(rewriteOk({ from: "/about", to: "/about-us" })).toBe(true);
    expect(rewriteOk({ from: "/a/*", to: "/b/*" })).toBe(true);
    expect(rewriteOk({ from: "/docs/*", to: "https://docs.example.com/*" })).toBe(true);
    expect(rewriteOk({ from: "/blog/*", to: "https://acme.ghost.io/blog/*" })).toBe(true);
    expect(rewriteOk({ from: "/status", to: "https://status.acme.com" })).toBe(true);
    expect(rewriteSite("https://docs.example.com/*")).toBe("docs.example.com");
    expect(rewriteSite("/docs")).toBeNull();
  });
  it("never reaches an address, a port, a local name or the server's own containers", () => {
    for (const to of ["https://10.0.0.1/", "https://127.0.0.1", "https://[::1]/", "https://app:3000/", "https://web-slot", "https://db.internal/", "https://printer.local/",
      "https://localhost/", "https://a.localhost/", "https://site.com:8443/", "https://user@site.com/", "http://site.com/", "https://site.com/x y", "https://site.com/{env.X}", "https://site.com/../x", "https://x.home.arpa/"]) {
      expect(rewriteOk({ from: "/x", to }), to).toBe(false);
    }
  });
  it("refuses loops and broken patterns", () => {
    for (const bad of [{ from: "/same", to: "/same" }, { from: "/x", to: "/y/*" }, { from: "x", to: "/y" }, { from: "/../x", to: "/y" }, { from: "/x", to: "//evil.com" }, { from: "/x", to: '/y" }' }]) {
      expect(rewriteOk(bad), JSON.stringify(bad)).toBe(false);
    }
  });
  it("names the problem and keeps valid rules", () => {
    expect(validateRouting({ rewrites: [{ from: "/x", to: "https://10.0.0.1" }] })).toEqual({ ok: false, error: "rewrite_invalid" });
    expect(validateRouting({ rewrites: Array.from({ length: 21 }, (_, i) => ({ from: `/a${i}`, to: "/b" })) })).toEqual({ ok: false, error: "too_many_rewrites" });
    const r = validateRouting({ rewrites: [{ from: " /docs/* ", to: "https://Docs.Example.com/*" }] });
    expect(r.ok && r.rules.rewrites).toEqual([{ from: "/docs/*", to: "https://docs.example.com/*" }]);
    expect(routingOf({ rewrites: [{ from: "/a", to: "/b" }, { from: "/x", to: "https://127.0.0.1" }] }).rewrites).toEqual([{ from: "/a", to: "/b" }]);
    expect(describeRouting({ ...routingOf({ rewrites: [{ from: "/a", to: "/b" }] }) }, false)).toContain("1 rewrite");
  });
  it("sends rewrites to the server", () => {
    expect(agentRouting(routingOf({ rewrites: [{ from: "/a", to: "/b" }] }), null, "release", "prod").rewrites).toEqual([{ from: "/a", to: "/b" }]);
  });
});

describe("redirects", () => {
  it("accepts paths, prefixes and https destinations", () => {
    expect(redirectOk({ from: "/old", to: "/new", status: 308 })).toBe(true);
    expect(redirectOk({ from: "/blog/*", to: "/news/*", status: 301 })).toBe(true);
    expect(redirectOk({ from: "/docs/*", to: "https://docs.example.com/*", status: 302 })).toBe(true);
  });
  it("refuses anything that could break the server configuration or loop", () => {
    for (const bad of [
      { from: "old", to: "/new", status: 308 }, { from: "/a b", to: "/new", status: 308 }, { from: "/x", to: '/y" }', status: 301 },
      { from: "/x", to: "/y{z}", status: 301 }, { from: "/x", to: "http://example.com", status: 301 }, { from: "/x", to: "/y", status: 200 },
      { from: "/x", to: "/y/*", status: 301 }, { from: "/same", to: "/same", status: 301 }, { from: "/../etc", to: "/y", status: 301 },
    ]) expect(redirectOk(bad), JSON.stringify(bad)).toBe(false);
  });
});

describe("headers", () => {
  it("allows ordinary security headers", () => {
    expect(headerOk({ path: "/*", name: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" })).toBe(true);
    expect(headerOk({ path: "/*", name: "Content-Security-Policy", value: "default-src 'self'; img-src 'self' data:" })).toBe(true);
  });
  it("refuses quotes, braces, newlines and hop-by-hop or identity headers", () => {
    for (const bad of [{ name: "X", value: 'a"b' }, { name: "X", value: "{env.SECRET}" }, { name: "X", value: "a\nb" }, { name: "Host", value: "x" }, { name: "Set-Cookie", value: "a=b" }, { name: "X Y", value: "z" }]) {
      expect(headerOk({ path: "/*", ...bad }), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("validateRouting", () => {
  it("keeps the saved password unless one is given, and removes it with null", () => {
    expect(validateRouting({})).toMatchObject({ ok: true, password: undefined });
    expect(validateRouting({ password: null })).toMatchObject({ ok: true, password: null });
    expect(validateRouting({ password: "long-enough" })).toMatchObject({ ok: true, password: "long-enough" });
    expect(validateRouting({ password: "short" })).toEqual({ ok: false, error: "password_too_short" });
  });
  it("defaults the status to 308 and the header path to everything", () => {
    const r = validateRouting({ redirects: [{ from: "/a", to: "/b" }], headers: [{ name: "X-Frame-Options", value: "DENY" }] });
    expect(r.ok && r.rules).toEqual({ redirects: [{ from: "/a", to: "/b", status: 308 }], rewrites: [], headers: [{ path: "/*", name: "X-Frame-Options", value: "DENY" }], protect: "previews", firewall: { blockIps: [], allowIps: [] } });
  });
  it("names the problem", () => {
    expect(validateRouting({ redirects: [{ from: "/a", to: "/b c" }] })).toEqual({ ok: false, error: "redirect_invalid" });
    expect(validateRouting({ headers: [{ name: "Host", value: "x" }] })).toEqual({ ok: false, error: "header_invalid" });
    expect(validateRouting({ protect: "everything" })).toEqual({ ok: false, error: "protection_invalid" });
    expect(validateRouting({ redirects: Array.from({ length: 51 }, (_, i) => ({ from: `/a${i}`, to: "/b" })) })).toEqual({ ok: false, error: "too_many_redirects" });
  });
  it("drops invalid saved rules instead of sending them to a server", () => {
    expect(routingOf({ redirects: [{ from: "/a", to: "/b", status: 301 }, { from: "bad", to: "/x" }], headers: [{ name: "Host", value: "x" }], protect: "x" })).toEqual({ redirects: [{ from: "/a", to: "/b", status: 301 }], rewrites: [], headers: [], protect: "previews", firewall: { blockIps: [], allowIps: [] } });
    expect(routingOf(null)).toEqual({ redirects: [], rewrites: [], headers: [], protect: "previews", firewall: { blockIps: [], allowIps: [] } });
  });
});

describe("protection", () => {
  it("covers previews, and non-production environments when asked", () => {
    expect(protectedSlot("previews", "preview", null)).toBe(true);
    expect(protectedSlot("previews", "snapshot", null)).toBe(true);
    expect(protectedSlot("previews", "release", "stage")).toBe(false);
    expect(protectedSlot("non_production", "release", "stage")).toBe(true);
    expect(protectedSlot("non_production", "release", "prod")).toBe(false);
  });
  it("sends the hash only where it applies", () => {
    const rules = routingOf({ protect: "previews" });
    expect(agentRouting(rules, "$2b$10$hash", "preview", null).basicAuth).toEqual({ user: "v19", hash: "$2b$10$hash" });
    expect(agentRouting(rules, "$2b$10$hash", "release", "prod").basicAuth).toBeNull();
    expect(agentRouting(rules, null, "preview", null).basicAuth).toBeNull();
  });
  it("summarizes for the audit log", () => {
    expect(describeRouting(routingOf({ redirects: [{ from: "/a", to: "/b" }], protect: "non_production" }), true)).toBe("1 redirect, 0 header rules, password on previews and non-production environments");
  });
});

describe("firewall", () => {
  it("accepts IPv4 and IPv6 addresses and ranges only", () => {
    for (const ok of ["203.0.113.7", "10.0.0.0/8", "2001:db8::/32", "::1", "fe80::1:2"]) expect(ipRuleOk(ok), ok).toBe(true);
    for (const bad of ["300.1.1.1", "10.0.0.0/33", "1.2.3", "example.com", "1.2.3.4 5.6.7.8", "2001:db8::1::2", "{env.X}", "::/129"]) expect(ipRuleOk(bad), bad).toBe(false);
  });
  it("validates, de-duplicates and sends the rules to every slot", () => {
    const r = validateRouting({ firewall: { blockIps: ["203.0.113.7", " 203.0.113.7 "], allowIps: ["10.0.0.0/8"] } });
    expect(r.ok && r.rules.firewall).toEqual({ blockIps: ["203.0.113.7"], allowIps: ["10.0.0.0/8"] });
    expect(validateRouting({ firewall: { blockIps: ["nope"] } })).toEqual({ ok: false, error: "firewall_invalid" });
    expect(validateRouting({ firewall: { blockIps: Array.from({ length: 101 }, (_, i) => `10.0.0.${i % 250}`) } })).toEqual({ ok: false, error: "firewall_invalid" });
    const rules = routingOf({ firewall: { blockIps: ["1.2.3.4", "bad"] } });
    expect(agentRouting(rules, null, "release", "prod").firewall).toEqual({ blockIps: ["1.2.3.4"], allowIps: [] });
    expect(describeRouting(rules, false)).toBe("0 redirects, 0 header rules, 1 IP rule, no password");
  });
});
