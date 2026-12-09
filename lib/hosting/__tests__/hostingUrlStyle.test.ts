import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_URL_STYLE, agentRouting, describeRouting, describeUrlStyle, routingOf, urlStyleOf, validateRouting } from "../hostingRouting";

describe("URL style", () => {
  it("defaults to leaving addresses as typed", () => {
    expect(DEFAULT_URL_STYLE).toEqual({ trailingSlash: "keep", cleanUrls: false });
    expect(urlStyleOf(undefined)).toEqual(DEFAULT_URL_STYLE);
    expect(urlStyleOf({ trailingSlash: "sideways", cleanUrls: "yes" })).toEqual(DEFAULT_URL_STYLE);
    expect(urlStyleOf({ trailingSlash: "remove", cleanUrls: true })).toEqual({ trailingSlash: "remove", cleanUrls: true });
  });
  it("is validated with the rest of the routing and kept when not sent", () => {
    const r = validateRouting({ urls: { trailingSlash: "add", cleanUrls: true } });
    expect(r.ok && r.rules.urls).toEqual({ trailingSlash: "add", cleanUrls: true });
    const none = validateRouting({});
    expect(none.ok && none.rules.urls).toEqual(DEFAULT_URL_STYLE);
    expect(validateRouting({ urls: { trailingSlash: "both" } })).toEqual({ ok: false, error: "urls_invalid" });
    expect(validateRouting({ urls: { trailingSlash: "keep", cleanUrls: "on" } })).toEqual({ ok: false, error: "urls_invalid" });
    expect(validateRouting({ urls: "remove" })).toEqual({ ok: false, error: "urls_invalid" });
  });
  it("reads back from what was saved and goes to the agent", () => {
    const rules = routingOf({ urls: { trailingSlash: "remove", cleanUrls: true } });
    expect(rules.urls).toEqual({ trailingSlash: "remove", cleanUrls: true });
    expect(agentRouting(rules, null, "release", "prod").urls).toEqual({ trailingSlash: "remove", cleanUrls: true });
    expect(describeRouting(rules, false)).toContain("trailing slashes removed");
    expect(describeRouting(rules, false)).toContain("clean URLs");
  });
  it("says what happens in plain words", () => {
    expect(describeUrlStyle(DEFAULT_URL_STYLE)).toBe("Addresses are left as visitors type them");
    expect(describeUrlStyle({ trailingSlash: "remove", cleanUrls: true })).toBe("/about/ goes to /about; /about.html goes to /about");
    expect(describeUrlStyle({ trailingSlash: "add", cleanUrls: true })).toBe("/about goes to /about/; /about.html goes to /about/");
  });
});

describe("URL style on the server agent", () => {
  const src = readFileSync("deploy/hosting/agent.mjs", "utf8");
  const part = src.slice(src.indexOf("// Routing rules from V19"), src.indexOf("let lastCaddyfile"));
  const { routingLines } = new Function(`const SLOT_RE = /^[a-z0-9][a-z0-9-]{0,47}$/; const AGENT_HOST = "agent"; const ACCESS_PORT = 7419;\n${part}\nreturn { routingLines };`)() as { routingLines: (r: unknown, slot?: string) => string[] };
  it("writes nothing for the default", () => {
    const out = routingLines({ urls: { trailingSlash: "keep", cleanUrls: false } }, "web-prod").join("\n");
    expect(out).not.toContain("v19slash");
    expect(out).not.toContain("v19clean");
    expect(routingLines({}, "web-prod").join("\n")).not.toContain("v19slash");
  });
  it("removes trailing slashes and drops .html with permanent redirects that keep the query", () => {
    const out = routingLines({ urls: { trailingSlash: "remove", cleanUrls: true } }, "web-prod").join("\n");
    expect(out).toContain("@v19slash path_regexp v19ts ^(.+)/$");
    expect(out).toContain("redir @v19slash {re.v19ts.1}{?query} 308");
    expect(out).toContain("redir @v19cleanroot /{?query} 308");
    expect(out).toContain("redir @v19cleanidx {re.v19ci.1}{?query} 308");
    expect(out).toContain("redir @v19cleanhtml {re.v19ch.1}{?query} 308");
  });
  it("adds trailing slashes only to paths without a file extension", () => {
    const out = routingLines({ urls: { trailingSlash: "add", cleanUrls: true } }, "web-prod").join("\n");
    expect(out).toContain("@v19slash path_regexp v19ts ^(.*/[^/.]+)$");
    expect(out).toContain("redir @v19slash {re.v19ts.1}/{?query} 308");
    expect(out).toContain("redir @v19cleanhtml {re.v19ch.1}/{?query} 308");
    const re = /^(.*\/[^/.]+)$/;
    expect(re.test("/about")).toBe(true);
    expect(re.test("/logo.png")).toBe(false);
    expect(re.test("/about/")).toBe(false);
  });
  it("lets the owner's own redirects go first", () => {
    const out = routingLines({ redirects: [{ from: "/old", to: "/new", status: 308 }], urls: { trailingSlash: "add", cleanUrls: false } }, "web-prod").join("\n");
    expect(out.indexOf("/new")).toBeGreaterThan(-1);
    expect(out.indexOf("/new")).toBeLessThan(out.indexOf("redir @v19slash"));
  });
  it("ignores a style it doesn't know", () => {
    expect(routingLines({ urls: { trailingSlash: "sideways", cleanUrls: "yes" } }, "web-prod").join("\n")).not.toMatch(/v19slash|v19clean/);
  });
});
