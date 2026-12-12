import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cleanRateLimit, countRequest, describeRateLimit, rateLimitHitsLine, rateLimitsOf, validateRateLimits } from "../hostingRateLimits";
import { firewallHitsOf } from "../hostingFirewallRules";
import { agentRouting, describeRouting, routingOf, validateRouting } from "../hostingRouting";

const login = { id: "rlogin", name: "Sign-in attempts", action: "deny", path: "/api/login", methods: ["post"], limit: 10, windowSeconds: 60 };

describe("rate limit rules", () => {
  it("cleans a valid limit and upper-cases methods", () => {
    expect(cleanRateLimit(login)).toEqual({ ...login, methods: ["POST"] });
    expect(cleanRateLimit({ ...login, action: undefined })?.action).toBe("deny");
  });
  it("refuses bad paths, limits, windows, ids and methods", () => {
    for (const bad of [
      { ...login, path: "" }, { ...login, path: "api" }, { ...login, path: "/a/../b" }, { ...login, path: "/a\"b" },
      { ...login, limit: 0 }, { ...login, limit: 10_001 }, { ...login, limit: 2.5 }, { ...login, limit: "10" },
      { ...login, windowSeconds: 30 }, { ...login, id: "x1" }, { ...login, id: "rmprobes" }, { ...login, id: "rmscanners" },
      { ...login, methods: ["TRACE"] }, { ...login, name: "" }, { ...login, action: "block" },
    ]) expect(cleanRateLimit(bad)).toBeNull();
  });
  it("validates the whole list strictly and keeps ids apart from the firewall rules", () => {
    expect(validateRateLimits([login]).ok).toBe(true);
    expect(validateRateLimits([login, login])).toEqual({ ok: false, error: "rate_limit_invalid" });
    expect(validateRateLimits([login], ["rlogin"])).toEqual({ ok: false, error: "rate_limit_invalid" });
    expect(validateRateLimits(Array.from({ length: 11 }, (_, i) => ({ ...login, id: `rl${i}` })))).toEqual({ ok: false, error: "too_many_rate_limits" });
    expect(validateRateLimits("x")).toEqual({ ok: false, error: "rate_limit_invalid" });
    expect(rateLimitsOf([login, { bad: true }, login])).toHaveLength(1);
  });
  it("says what a limit does in one sentence", () => {
    expect(describeRateLimit(cleanRateLimit(login)!)).toBe("At most 10 POST requests a minute to /api/login from each address; refuse the rest with 429");
    expect(describeRateLimit(cleanRateLimit({ ...login, path: "/api/*", methods: [], limit: 1, windowSeconds: 10, action: "log" })!)).toBe("At most 1 request per 10 seconds to anything under /api/ from each address; only count the rest");
  });
  it("reports activity plainly", () => {
    const now = new Date("2026-12-09T10:00:00Z");
    expect(rateLimitHitsLine("deny", undefined, now)).toBe("Nobody went over the limit in the last 24 hours.");
    expect(rateLimitHitsLine("deny", { ruleId: "rlogin", count: 42, lastAt: "2026-12-09T09:57:00Z" }, now)).toBe("Refused 42 requests over the limit in the last 24 hours, last 3 min ago.");
    expect(rateLimitHitsLine("log", { ruleId: "rlogin", count: 1, lastAt: null }, now)).toBe("1 request went over the limit (counted only) in the last 24 hours.");
  });
  it("counts a fixed window per key", () => {
    const c = new Map<string, { start: number; n: number }>();
    const t = 1_000_000;
    expect(countRequest(c, "k", 2, 10, t)).toEqual({ over: false, retryAfter: 10 });
    expect(countRequest(c, "k", 2, 10, t + 1000).over).toBe(false);
    expect(countRequest(c, "k", 2, 10, t + 2500)).toEqual({ over: true, retryAfter: 8 });
    expect(countRequest(c, "other", 2, 10, t + 2500).over).toBe(false);
    expect(countRequest(c, "k", 2, 10, t + 10_000).over).toBe(false);
  });
});

describe("rate limits in routing", () => {
  it("saves, reads and sends them to the agent", () => {
    const checked = validateRouting({ firewall: { rateLimits: [login] } });
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.rules.firewall.rateLimits).toHaveLength(1);
    const saved = routingOf(JSON.parse(JSON.stringify(checked.rules)));
    expect(saved.firewall.rateLimits[0].limit).toBe(10);
    expect(agentRouting(saved, null, "release", "prod").firewall.rateLimits[0].id).toBe("rlogin");
    expect(describeRouting(saved, false)).toContain("1 rate limit");
  });
  it("refuses a limit that reuses a firewall rule's id", () => {
    expect(validateRouting({ firewall: { rules: [{ id: "rlogin", name: "x", path: "/a" }], rateLimits: [login] } })).toEqual({ ok: false, error: "rate_limit_invalid" });
  });
  it("counts reported over-the-limit requests with the firewall's hits", () => {
    const raw: Record<string, number> = { rmprobes: 1, rmscanners: 1 };
    for (let i = 0; i < 20; i++) raw[`r${i}`] = 1;
    for (let i = 0; i < 10; i++) raw[`rl${i}`] = 2;
    expect(Object.keys(firewallHitsOf(raw))).toHaveLength(32);
  });
});

describe("rate limits on the server agent", () => {
  const src = readFileSync("deploy/hosting/agent.mjs", "utf8");
  const part = src.slice(src.indexOf("// Routing rules from V19"), src.indexOf("let lastCaddyfile"));
  const { routingLines } = new Function(`const SLOT_RE = /^[a-z0-9][a-z0-9-]{0,47}$/; const AGENT_HOST = "agent"; const ACCESS_PORT = 7419;\n${part}\nreturn { routingLines };`)() as { routingLines: (r: unknown, slot?: string) => string[] };
  it("asks the agent through forward_auth for each valid limit, after the firewall rules", () => {
    const out = routingLines({ firewall: { rules: [{ id: "r1", action: "deny", path: "/x" }], rateLimits: [
      { ...login, methods: ["POST"] },
      { id: "rsearch", action: "log", path: "/search*", methods: [], limit: 2, windowSeconds: 600 },
      { id: "rbad", action: "deny", path: "/a b", methods: [], limit: 2, windowSeconds: 60 },
      { id: "r1", action: "deny", path: "/dup", methods: [], limit: 2, windowSeconds: 60 },
    ] } }, "web-prod").join("\n");
    expect(out).toContain("@v19rl0 {\n    path /api/login\n    method POST\n  }");
    expect(out).toContain("@v19rl1 {\n    path /search*\n  }");
    expect(out).toContain("forward_auth @v19rl0 agent:7419 {\n      uri /v19/limit?slot=web-prod&rule=rlogin\n      header_up X-V19-Client {remote_host}\n    }");
    expect(out).toContain("rule=rsearch");
    expect(out).not.toContain("rbad");
    expect(out).not.toContain("/dup");
    expect(out.indexOf('respond @v19fw0 "Forbidden" 403')).toBeLessThan(out.indexOf("forward_auth @v19rl0"));
  });
  it("writes nothing without a valid slot", () => {
    expect(routingLines({ firewall: { rateLimits: [{ ...login, methods: ["POST"] }] } }, "").join("\n")).not.toContain("forward_auth");
  });
  it("counts the same way V19 says it does", () => {
    const v19 = readFileSync("lib/hosting/hostingRateLimits.ts", "utf8");
    const core = (t: string) => { const i = t.indexOf("const c = counters.get(key);"); return t.slice(i, t.indexOf("\n}", i)).replace(/\s+/g, " "); };
    expect(core(src)).toBe(core(v19));
    expect(core(src)).toContain("c.n > limit");
  });
});
