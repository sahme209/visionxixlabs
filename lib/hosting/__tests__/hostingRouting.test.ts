import { describe, expect, it } from "vitest";
import { agentRouting, describeRouting, headerOk, protectedSlot, redirectOk, routingOf, validateRouting } from "../hostingRouting";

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
    expect(r.ok && r.rules).toEqual({ redirects: [{ from: "/a", to: "/b", status: 308 }], headers: [{ path: "/*", name: "X-Frame-Options", value: "DENY" }], protect: "previews" });
  });
  it("names the problem", () => {
    expect(validateRouting({ redirects: [{ from: "/a", to: "/b c" }] })).toEqual({ ok: false, error: "redirect_invalid" });
    expect(validateRouting({ headers: [{ name: "Host", value: "x" }] })).toEqual({ ok: false, error: "header_invalid" });
    expect(validateRouting({ protect: "everything" })).toEqual({ ok: false, error: "protection_invalid" });
    expect(validateRouting({ redirects: Array.from({ length: 51 }, (_, i) => ({ from: `/a${i}`, to: "/b" })) })).toEqual({ ok: false, error: "too_many_redirects" });
  });
  it("drops invalid saved rules instead of sending them to a server", () => {
    expect(routingOf({ redirects: [{ from: "/a", to: "/b", status: 301 }, { from: "bad", to: "/x" }], headers: [{ name: "Host", value: "x" }], protect: "x" })).toEqual({ redirects: [{ from: "/a", to: "/b", status: 301 }], headers: [], protect: "previews" });
    expect(routingOf(null)).toEqual({ redirects: [], headers: [], protect: "previews" });
  });
});

describe("protection", () => {
  it("covers previews, and non-production environments when asked", () => {
    expect(protectedSlot("previews", "preview", null)).toBe(true);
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
