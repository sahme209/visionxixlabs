/**
 * Firewall rules: match requests by path, method, User-Agent or another header and either refuse them (403) or only
 * count them ("log"), so a rule can be watched before it blocks anyone. Pure: no I/O. The server agent checks every
 * value again against the same patterns before it writes Caddy configuration.
 */

export const MAX_FIREWALL_RULES = 20;
/** Rate limits (lib/hosting/hostingRateLimits.ts) share this id space and report their counts with the rules. */
export const MAX_RATE_LIMITS = 10;
export const FIREWALL_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
export type FirewallMethod = (typeof FIREWALL_METHODS)[number];
export type FirewallAction = "deny" | "log";
export interface FirewallHeaderMatch { name: string; contains: string }
/** Every condition given must hold (AND). At least one condition. */
export interface FirewallRule { id: string; name: string; action: FirewallAction; path: string | null; methods: FirewallMethod[]; userAgent: string | null; header: FirewallHeaderMatch | null }

export const FIREWALL_RULE_ID_RE = /^r[0-9a-z]{1,10}$/;
const NAME_RE = /^[A-Za-z0-9 ._,:;()/+&'-]{1,60}$/;
const PATH_RE = /^\/[A-Za-z0-9._~\/-]{0,200}(\*)?$/;
/** Text a header must contain. No `*`, quotes or backslashes, so it can't change the match or break out of the configuration. */
export const FIREWALL_CONTAINS_RE = /^[A-Za-z0-9 ._\/:;()+,=@-]{1,80}$/;
const HEADER_NAME_RE = /^[A-Za-z0-9-]{1,64}$/;
/** Credentials and the host are never matched on: a rule must not depend on a secret, and domains have their own settings. */
const FORBIDDEN_HEADERS = new Set(["authorization", "cookie", "proxy-authorization", "host", "user-agent"]);

function pathOk(p: string): boolean {
  return PATH_RE.test(p) && !p.includes("//") && !p.split("/").includes("..");
}

/**
 * Protection sets V19 keeps for you, each switched off, counting only, or refusing. The lists are fixed, the same in
 * V19 and in the server agent (a test keeps them equal), so a set can't be edited into matching something else.
 */
export type ManagedSetMode = "off" | "log" | "deny";
export type ManagedSetKey = "probes" | "scanners";
export type ManagedRuleSets = Record<ManagedSetKey, ManagedSetMode>;
export const EMPTY_MANAGED_SETS: ManagedRuleSets = { probes: "off", scanners: "off" };
/** The id each set's matches are counted under; custom rules can never take these. */
export const MANAGED_SET_IDS: Record<ManagedSetKey, string> = { probes: "rmprobes", scanners: "rmscanners" };
/** Addresses bots try on every site looking for leaked files and old admin pages. Paths ignore case. */
export const MANAGED_PROBE_PATHS = [
  "/.env", "/.env.*", "/.git", "/.git/*", "/.svn/*", "/.hg/*", "/.aws/*", "/.ssh/*", "/.DS_Store", "/.htaccess", "/.htpasswd",
  "/wp-login.php", "/wp-admin/*", "/wp-config.php*", "/xmlrpc.php", "/phpmyadmin*", "/pma/*", "/cgi-bin/*", "/vendor/phpunit/*",
  "/server-status", "/actuator/*", "/boaform/*", "/HNAP1*",
] as const;
/** User-Agents of well-known vulnerability scanners. Matching is case-sensitive, so the usual spellings are listed. */
export const MANAGED_SCANNER_AGENTS = [
  "sqlmap", "Nikto", "nikto", "Nmap", "nmap", "masscan", "zgrab", "Nuclei", "nuclei", "WPScan", "wpscan", "DirBuster", "gobuster",
  "Fuzz Faster U Fool", "Acunetix", "Netsparker", "Nessus", "OpenVAS", "ZmEu",
] as const;
export const MANAGED_SETS: ReadonlyArray<{ key: ManagedSetKey; name: string; explain: string; caution: string; entries: readonly string[] }> = [
  { key: "probes", name: "Attack probes", explain: "Requests for leaked secrets and source (.env, .git, .aws), old admin pages (wp-admin, phpMyAdmin) and server internals that bots try on every site.", caution: "Leave it off, or on Count only, if your app really serves any of these, like a WordPress site.", entries: MANAGED_PROBE_PATHS },
  { key: "scanners", name: "Scanner bots", explain: "Requests from well-known vulnerability scanners that announce themselves in the User-Agent, like sqlmap, Nikto and Nuclei.", caution: "A scanner you run on purpose against this app is refused too while this is on Refuse.", entries: MANAGED_SCANNER_AGENTS },
];
const MANAGED_ID_SET = new Set(Object.values(MANAGED_SET_IDS));

/** Saved sets, tolerant: anything unknown is off. */
export function managedRuleSetsOf(raw: unknown): ManagedRuleSets {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const mode = (v: unknown): ManagedSetMode => (v === "log" || v === "deny" ? v : "off");
  return { probes: mode(o.probes), scanners: mode(o.scanners) };
}
/** What the cockpit sends: only the two sets and the three modes, or nothing is saved. Absent means off. */
export function validateManagedRuleSets(raw: unknown): { ok: true; sets: ManagedRuleSets } | { ok: false; error: "firewall_managed_invalid" } {
  if (raw === undefined || raw === null) return { ok: true, sets: { ...EMPTY_MANAGED_SETS } };
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "firewall_managed_invalid" };
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).some((k) => k !== "probes" && k !== "scanners")) return { ok: false, error: "firewall_managed_invalid" };
  const ok = (v: unknown) => v === undefined || v === "off" || v === "log" || v === "deny";
  if (!ok(o.probes) || !ok(o.scanners)) return { ok: false, error: "firewall_managed_invalid" };
  return { ok: true, sets: managedRuleSetsOf(o) };
}
/** How many sets are on (counting or refusing). */
export function managedSetsOn(sets: ManagedRuleSets): number {
  return (Object.values(sets) as ManagedSetMode[]).filter((m) => m !== "off").length;
}

/** Parses one rule; null when anything is wrong. */
export function cleanFirewallRule(v: unknown): FirewallRule | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id : "";
  const name = typeof r.name === "string" ? r.name.trim() : "";
  if (!FIREWALL_RULE_ID_RE.test(id) || MANAGED_ID_SET.has(id) || !NAME_RE.test(name)) return null;
  const action = r.action === undefined ? "deny" : r.action;
  if (action !== "deny" && action !== "log") return null;
  const path = r.path === undefined || r.path === null || r.path === "" ? null : typeof r.path === "string" ? r.path.trim() : undefined;
  if (path === undefined || (path !== null && !pathOk(path))) return null;
  const rawMethods = r.methods === undefined || r.methods === null ? [] : Array.isArray(r.methods) ? r.methods : null;
  if (!rawMethods) return null;
  const methods: FirewallMethod[] = [];
  for (const m of rawMethods) {
    const up = typeof m === "string" ? m.trim().toUpperCase() : "";
    if (!(FIREWALL_METHODS as readonly string[]).includes(up)) return null;
    if (!methods.includes(up as FirewallMethod)) methods.push(up as FirewallMethod);
  }
  const userAgent = r.userAgent === undefined || r.userAgent === null || r.userAgent === "" ? null : typeof r.userAgent === "string" ? r.userAgent.trim() : undefined;
  if (userAgent === undefined || (userAgent !== null && !FIREWALL_CONTAINS_RE.test(userAgent))) return null;
  let header: FirewallHeaderMatch | null = null;
  if (r.header !== undefined && r.header !== null) {
    if (typeof r.header !== "object" || Array.isArray(r.header)) return null;
    const h = r.header as Record<string, unknown>;
    const hn = typeof h.name === "string" ? h.name.trim() : "";
    const hc = typeof h.contains === "string" ? h.contains.trim() : "";
    if (!HEADER_NAME_RE.test(hn) || FORBIDDEN_HEADERS.has(hn.toLowerCase()) || !FIREWALL_CONTAINS_RE.test(hc)) return null;
    header = { name: hn, contains: hc };
  }
  if (!path && !methods.length && !userAgent && !header) return null;
  return { id, name, action, path, methods, userAgent, header };
}

/** Saved rules, tolerant: anything invalid or repeated is dropped. */
export function firewallRulesOf(raw: unknown): FirewallRule[] {
  const out: FirewallRule[] = [];
  for (const v of Array.isArray(raw) ? raw : []) {
    const r = cleanFirewallRule(v);
    if (r && !out.some((x) => x.id === r.id) && out.length < MAX_FIREWALL_RULES) out.push(r);
  }
  return out;
}

export type FirewallRulesError = "firewall_rule_invalid" | "too_many_firewall_rules";
/** What the cockpit sends: every rule must be valid and ids unique, or nothing is saved. */
export function validateFirewallRules(raw: unknown): { ok: true; rules: FirewallRule[] } | { ok: false; error: FirewallRulesError } {
  if (raw === undefined || raw === null) return { ok: true, rules: [] };
  if (!Array.isArray(raw)) return { ok: false, error: "firewall_rule_invalid" };
  if (raw.length > MAX_FIREWALL_RULES) return { ok: false, error: "too_many_firewall_rules" };
  const rules = raw.map(cleanFirewallRule);
  if (rules.some((r) => !r)) return { ok: false, error: "firewall_rule_invalid" };
  const ids = new Set(rules.map((r) => r!.id));
  if (ids.size !== rules.length) return { ok: false, error: "firewall_rule_invalid" };
  return { ok: true, rules: rules as FirewallRule[] };
}

/** One plain sentence: "Refuse POST requests to /wp-admin* from a User-Agent containing sqlmap". */
export function describeFirewallRule(r: FirewallRule): string {
  const verb = r.action === "deny" ? "Refuse" : "Count";
  const what = r.methods.length ? `${r.methods.join(", ")} requests` : "requests";
  const parts = [`${verb} ${what}`];
  if (r.path) parts.push(r.path.endsWith("*") ? `to anything under ${r.path.slice(0, -1) || "/"}` : `to ${r.path}`);
  if (r.userAgent) parts.push(`from a User-Agent containing “${r.userAgent}”`);
  if (r.header) parts.push(`with ${r.header.name} containing “${r.header.contains}”`);
  return parts.join(" ");
}

/** A new rule id that isn't taken. `random` is injected so tests are stable. */
export function newFirewallRuleId(taken: string[], random: () => number = Math.random): string {
  for (let i = 0; i < 50; i++) {
    const id = `r${Math.floor(random() * 36 ** 6).toString(36)}`;
    if (FIREWALL_RULE_ID_RE.test(id) && !MANAGED_ID_SET.has(id) && !taken.includes(id)) return id;
  }
  return `r${Date.now().toString(36)}`;
}

/** Hits reported by a server for one minute: rule id → count. Anything malformed is dropped. */
export function firewallHitsOf(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  let n = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (n >= MAX_FIREWALL_RULES + MAX_RATE_LIMITS + MANAGED_ID_SET.size) break;
    if (!FIREWALL_RULE_ID_RE.test(k) || typeof v !== "number" || !Number.isInteger(v) || v <= 0) continue;
    out[k] = Math.min(v, 1_000_000);
    n++;
  }
  return out;
}

export interface FirewallRuleHits { ruleId: string; count: number; lastAt: string | null }
/** One line for a rule's activity: "Refused 132 requests in the last 24 hours, last 4 min ago." */
export function firewallHitsLine(action: FirewallAction | ManagedSetMode, hits: FirewallRuleHits | undefined, now: Date): string {
  if (action === "off") return "Off.";
  if (!hits || !hits.count) return action === "deny" ? "Refused nothing in the last 24 hours." : "Matched nothing in the last 24 hours.";
  const n = `${hits.count.toLocaleString("en-US")} request${hits.count === 1 ? "" : "s"}`;
  const ago = hits.lastAt ? agoText(now.getTime() - Date.parse(hits.lastAt)) : null;
  return `${action === "deny" ? "Refused" : "Matched"} ${n} in the last 24 hours${ago ? `, last ${ago}` : ""}.`;
}

function agoText(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return `${h} hour${h === 1 ? "" : "s"} ago`;
}
