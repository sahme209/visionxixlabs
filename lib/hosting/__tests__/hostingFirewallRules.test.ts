import { describe, expect, it } from "vitest";
import { MANAGED_PROBE_PATHS, MANAGED_SCANNER_AGENTS, MANAGED_SET_IDS, cleanFirewallRule, describeFirewallRule, firewallHitsLine, firewallHitsOf, firewallRulesOf, managedRuleSetsOf, newFirewallRuleId, validateFirewallRules, validateManagedRuleSets } from "../hostingFirewallRules";
import { agentRouting, describeRouting, routingOf, validateRouting } from "../hostingRouting";
import { parseTraffic } from "../hostingOps";

const rule = { id: "r1", name: "Block scanners", action: "deny", path: "/wp-admin*", methods: ["post", "GET", "GET"], userAgent: "sqlmap", header: { name: "X-Debug", contains: "on" } };

describe("firewall rules", () => {
  it("cleans a rule: upper-case methods once, trimmed text, deny by default", () => {
    expect(cleanFirewallRule(rule)).toEqual({ id: "r1", name: "Block scanners", action: "deny", path: "/wp-admin*", methods: ["POST", "GET"], userAgent: "sqlmap", header: { name: "X-Debug", contains: "on" } });
    expect(cleanFirewallRule({ id: "r2", name: "Posts", methods: ["POST"] })).toMatchObject({ action: "deny", path: null, userAgent: null, header: null });
  });
  it("refuses anything that could change the match or break out of the server configuration", () => {
    const bad = [
      { ...rule, id: "R1" }, { ...rule, id: "x" }, { ...rule, name: "" }, { ...rule, name: 'a"b' }, { ...rule, action: "allow" },
      { ...rule, path: "wp-admin" }, { ...rule, path: "/a/../b" }, { ...rule, path: "/a//b" }, { ...rule, path: "/a*b" },
      { ...rule, methods: ["TRACE"] }, { ...rule, methods: "GET" },
      { ...rule, userAgent: "a*b" }, { ...rule, userAgent: 'a"b' }, { ...rule, userAgent: "a}b" }, { ...rule, userAgent: "x".repeat(81) },
      { ...rule, header: { name: "Authorization", contains: "Bearer" } }, { ...rule, header: { name: "cookie", contains: "a" } }, { ...rule, header: { name: "Host", contains: "a" } },
      { ...rule, header: { name: "User-Agent", contains: "a" } }, { ...rule, header: { name: "X Bad", contains: "a" } }, { ...rule, header: { name: "X-A", contains: "" } },
      { id: "r3", name: "Nothing to match", action: "deny" },
    ];
    for (const b of bad) expect(cleanFirewallRule(b), JSON.stringify(b)).toBeNull();
  });
  it("validates the whole list strictly and saved lists tolerantly", () => {
    expect(validateFirewallRules(undefined)).toEqual({ ok: true, rules: [] });
    expect(validateFirewallRules([rule, { ...rule, name: "Again" }])).toEqual({ ok: false, error: "firewall_rule_invalid" });
    expect(validateFirewallRules([rule, { id: "r2", name: "x" }])).toEqual({ ok: false, error: "firewall_rule_invalid" });
    expect(validateFirewallRules(Array.from({ length: 21 }, (_, i) => ({ ...rule, id: `r${i}` })))).toEqual({ ok: false, error: "too_many_firewall_rules" });
    expect(firewallRulesOf([rule, { ...rule, name: "dup" }, { id: "bad" }]).map((r) => r.name)).toEqual(["Block scanners"]);
  });
  it("travels inside the routing rules to every slot and shows in the audit summary", () => {
    const r = validateRouting({ firewall: { blockIps: [], allowIps: [], rules: [rule] } });
    expect(r.ok && r.rules.firewall.rules).toHaveLength(1);
    expect(validateRouting({ firewall: { rules: [{ id: "r9" }] } })).toEqual({ ok: false, error: "firewall_rule_invalid" });
    const saved = routingOf({ firewall: { rules: [rule] } });
    expect(agentRouting(saved, null, "release", "prod").firewall.rules[0].id).toBe("r1");
    expect(describeRouting(saved, false)).toContain("1 firewall rule");
  });
  it("describes a rule in one plain sentence", () => {
    expect(describeFirewallRule(cleanFirewallRule(rule)!)).toBe("Refuse POST, GET requests to anything under /wp-admin from a User-Agent containing “sqlmap” with X-Debug containing “on”");
    expect(describeFirewallRule(cleanFirewallRule({ id: "r2", name: "x", action: "log", path: "/login" })!)).toBe("Count requests to /login");
  });
  it("reads the counts a server reports and drops anything malformed", () => {
    expect(firewallHitsOf({ r1: 3, r2: 0, R3: 4, r4: 1.5, r5: "2", r6: 5e9 })).toEqual({ r1: 3, r6: 1_000_000 });
    expect(firewallHitsOf(null)).toEqual({});
    const [t] = parseTraffic([{ slot: "web-prod", requests: 3, firewallHits: { r1: 2 } }]);
    expect(t.firewallHits).toEqual({ r1: 2 });
    expect(parseTraffic([{ slot: "web-prod", requests: 3 }])[0].firewallHits).toBeUndefined();
  });
  it("says what a rule caught, and nothing when it caught nothing", () => {
    const now = new Date("2026-12-09T12:00:00Z");
    expect(firewallHitsLine("deny", { ruleId: "r1", count: 1320, lastAt: "2026-12-09T11:56:00Z" }, now)).toBe("Refused 1,320 requests in the last 24 hours, last 4 min ago.");
    expect(firewallHitsLine("log", { ruleId: "r1", count: 1, lastAt: "2026-12-09T09:00:00Z" }, now)).toBe("Matched 1 request in the last 24 hours, last 3 hours ago.");
    expect(firewallHitsLine("deny", undefined, now)).toBe("Refused nothing in the last 24 hours.");
  });
  it("makes ids that are new and valid", () => {
    let n = 0;
    const seq = [0.1, 0.1, 0.2];
    const id1 = newFirewallRuleId([], () => seq[n++]);
    expect(id1).toMatch(/^r[0-9a-z]{1,10}$/);
    expect(newFirewallRuleId([id1], () => seq[n++])).not.toBe(id1);
  });
});

describe("protection sets", () => {
  it("are off unless a known mode is saved, and refuse anything else the cockpit sends", () => {
    expect(managedRuleSetsOf(undefined)).toEqual({ probes: "off", scanners: "off" });
    expect(managedRuleSetsOf({ probes: "deny", scanners: "block", extra: "deny" })).toEqual({ probes: "deny", scanners: "off" });
    expect(validateManagedRuleSets({ probes: "log" })).toEqual({ ok: true, sets: { probes: "log", scanners: "off" } });
    for (const bad of [[], "deny", { probes: "block" }, { other: "deny" }]) expect(validateManagedRuleSets(bad)).toEqual({ ok: false, error: "firewall_managed_invalid" });
  });
  it("travel with the routing rules, show in the audit summary and keep their ids from custom rules", () => {
    const r = validateRouting({ firewall: { managed: { probes: "deny", scanners: "log" } } });
    expect(r.ok && r.rules.firewall.managed).toEqual({ probes: "deny", scanners: "log" });
    expect(validateRouting({ firewall: { managed: { probes: "on" } } })).toEqual({ ok: false, error: "firewall_managed_invalid" });
    const saved = routingOf({ firewall: { managed: { probes: "deny" } } });
    expect(agentRouting(saved, null, "release", "prod").firewall.managed.probes).toBe("deny");
    expect(describeRouting(saved, false)).toContain("1 protection set on");
    expect(cleanFirewallRule({ ...rule, id: MANAGED_SET_IDS.probes })).toBeNull();
    expect(firewallHitsOf({ rmprobes: 4, rmscanners: 2 })).toEqual({ rmprobes: 4, rmscanners: 2 });
    expect(firewallHitsLine("off", undefined, new Date())).toBe("Off.");
  });
});

describe("agent firewall rules in the Caddy configuration", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync("deploy/hosting/agent.mjs", "utf8");
  const part = src.slice(src.indexOf("// Routing rules from V19"), src.indexOf("let lastCaddyfile"));
  const { routingLines } = new Function(`const SLOT_RE = /^[a-z0-9][a-z0-9-]{0,47}$/; const AGENT_HOST = "agent"; const ACCESS_PORT = 7419;\n${part}\nreturn { routingLines };`)() as { routingLines: (r: unknown, slot?: string) => string[] };
  it("writes one matcher per valid rule, tags matches in the access log and refuses only deny rules", () => {
    const out = routingLines({ firewall: { rules: [
      { id: "r1", action: "deny", path: "/wp-admin*", methods: [], userAgent: null, header: null },
      { id: "r2", action: "log", path: null, methods: ["POST"], userAgent: "curl", header: null },
    ] } }, "web-prod").join("\n");
    expect(out).toContain("@v19fw0 {\n    path /wp-admin*\n  }");
    expect(out).toContain('@v19fw1 {\n    method POST\n    header User-Agent "*curl*"\n  }');
    expect(out).toContain("log_append @v19fw0 v19_rule r1\n    respond @v19fw0 \"Forbidden\" 403");
    expect(out).toContain("log_append @v19fw1 v19_rule r2");
    expect(out).not.toContain("respond @v19fw1");
  });
  it("drops rules that could break out of the configuration or match on credentials", () => {
    const out = routingLines({ firewall: { rules: [
      { id: "r1", action: "deny", userAgent: 'x"} respond 200' },
      { id: "r2", action: "deny", path: "/y", header: { name: "Cookie", contains: "a" } },
      { id: "bad id", action: "deny", path: "/x" },
      { id: "r3", action: "deny" },
      { id: "r4", action: "allow", path: "/x" },
    ] } }, "web-prod").join("\n");
    expect(out).not.toContain("v19fw");
  });
  it("writes each protection set as one matcher before custom rules, counted, refused only on Refuse", () => {
    const out = routingLines({ firewall: { managed: { probes: "deny", scanners: "log" }, rules: [{ id: "r1", action: "deny", path: "/x", methods: [] }] } }, "web-prod").join("\n");
    expect(out).toContain(`@v19mprobes path ${MANAGED_PROBE_PATHS.join(" ")}`);
    expect(out).toContain(`@v19mscanners {\n${MANAGED_SCANNER_AGENTS.map((a) => `    header User-Agent "*${a}*"`).join("\n")}\n  }`);
    expect(out).toContain('log_append @v19mprobes v19_rule rmprobes\n    respond @v19mprobes "Forbidden" 403');
    expect(out).toContain("log_append @v19mscanners v19_rule rmscanners");
    expect(out).not.toContain("respond @v19mscanners");
    expect(out.indexOf("@v19mprobes")).toBeLessThan(out.indexOf("@v19fw0"));
    expect(routingLines({ firewall: { managed: { probes: "on", scanners: 'deny" respond 200' } } }, "web-prod").join("\n")).not.toContain("v19m");
  });
  it("keeps the same text pattern as V19", async () => {
    const { FIREWALL_CONTAINS_RE } = await import("../hostingFirewallRules");
    expect(src).toContain(`const FW_CONTAINS_RE = ${FIREWALL_CONTAINS_RE.toString()};`);
  });
});
