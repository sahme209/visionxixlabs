/**
 * V19 Hosting routing rules an app's servers apply in front of it: redirects, response headers and password
 * protection for previews (and optionally every environment except production). Pure; the agent re-checks every
 * value against the same patterns before writing its Caddy configuration.
 */
import { rateLimitsOf, validateRateLimits, type RateLimitRule, type RateLimitsError } from "@/lib/hosting/hostingRateLimits";
import { EMPTY_MANAGED_SETS, firewallRulesOf, managedRuleSetsOf, managedSetsOn, validateFirewallRules, validateManagedRuleSets, type FirewallRule, type FirewallRulesError, type ManagedRuleSets } from "@/lib/hosting/hostingFirewallRules";
import type { AgentMemberAccess } from "@/lib/hosting/hostingMemberAccess";

export const MAX_REDIRECTS = 50;
export const MAX_HEADERS = 20;
export const MIN_PASSWORD_CHARS = 8;
export const PROTECTION_USER = "v19";
/** The sign-in name tests, monitors and crawlers use with an automation token (Basic auth, like `curl -u`). */
export const AUTOMATION_USER = "automation";
export const MAX_IP_RULES = 100;
export const MAX_REWRITES = 20;
export const MAX_DOMAIN_REDIRECTS = 10;
export const MAX_MAINTENANCE_IPS = 20;
export const DEFAULT_MAINTENANCE_MESSAGE = "We're making some improvements. Please check back in a few minutes.";

/** "/old", "/blog/*" (any path under /blog). */
const FROM_RE = /^\/[A-Za-z0-9._~\/-]{0,200}(\*)?$/;
/** "/new", "/news/*" (keeps what "*" matched), or "https://example.com/path". */
const TO_RE = /^(?:\/[A-Za-z0-9._~\/%-]{0,300}|https:\/\/[A-Za-z0-9.-]{1,253}(?::\d{1,5})?(?:\/[A-Za-z0-9._~\/%-]{0,300})?)(\*)?$/;
/**
 * A rewrite serves another path of the app, or a page of another public https site, under the visitor's address.
 * Outside sites: a lower-case DNS name with a real top-level domain, no port, no address literal, no credentials,
 * so the server never proxies to its own containers, the local network or a raw IP.
 */
const REWRITE_PATH_RE = /^\/[A-Za-z0-9._~\/%-]{0,300}(\*)?$/;
const REWRITE_SITE_RE = /^https:\/\/((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})(\/[A-Za-z0-9._~\/%-]{0,300})?(\*)?$/;
/** A custom domain as V19 Hosting stores it: lower-case DNS name with a real top-level domain. */
const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const PRIVATE_SUFFIXES = [".local", ".localhost", ".internal", ".lan", ".home.arpa", ".intranet", ".corp", ".test", ".invalid", ".example"];
const HEADER_NAME_RE = /^[A-Za-z0-9-]{1,64}$/;
/** Printable ASCII without quotes, backslashes or braces (they would end the value in the server's configuration). */
const HEADER_VALUE_RE = /^[\x20-\x21\x23-\x5b\x5d-\x7a\x7c\x7e]{1,512}$/;
const RESERVED_HEADERS = new Set(["host", "content-length", "transfer-encoding", "connection", "upgrade", "set-cookie", "www-authenticate", "server", "date"]);
const STATUSES = [301, 302, 307, 308] as const;
/** The maintenance page sentence: printable ASCII without quotes, backslashes, braces or HTML characters. */
const MAINTENANCE_MESSAGE_RE = /^[\x20-\x21\x23-\x25\x27-\x3b\x3d\x3f-\x5b\x5d-\x5f\x61-\x7a\x7c\x7e]{1,200}$/;
const ENV_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** One IPv4 or IPv6 address, optionally with a CIDR prefix length ("203.0.113.7", "10.0.0.0/8", "2001:db8::/32"). */
const IP_RE = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?:\/(?:3[0-2]|[12]?\d))?|[0-9a-f:]{2,39}(?:\/(?:12[0-8]|1[01]\d|\d?\d))?)$/;

export type RedirectStatus = (typeof STATUSES)[number];
export interface Redirect { from: string; to: string; status: RedirectStatus }
export interface HeaderRule { path: string; name: string; value: string }
/** from: "/docs/*"; to: "/help/*" (same app) or "https://docs.example.com/*" (another site). The address bar never changes. */
export interface Rewrite { from: string; to: string }
/**
 * Every request to `from` (one of the app's own domains) is sent to the same path on `to` (another of its domains),
 * e.g. www.example.com → example.com. Applied on the server that serves `from`, before the password and everything else.
 */
export interface DomainRedirect { from: string; to: string; status: RedirectStatus }
/** "previews": pull-request previews only. "non_production": previews and every environment that isn't production. */
export type ProtectionScope = "previews" | "non_production";
/** blockIps: always refused. allowIps: when any are listed, only those may reach the app. rules: custom matches (path, method, User-Agent, header) that refuse or only count. */
export interface Firewall { blockIps: string[]; allowIps: string[]; rules: FirewallRule[]; managed: ManagedRuleSets; rateLimits: RateLimitRule[] }
/**
 * Maintenance mode: the environments listed answer every visitor with a 503 maintenance page (Retry-After set, never
 * cached) instead of the app, except visitors from `allowIps` (the team, to check the work). The app keeps running.
 */
export interface Maintenance { environmentIds: string[]; message: string; allowIps: string[] }
export interface RoutingRules { redirects: Redirect[]; rewrites: Rewrite[]; domainRedirects: DomainRedirect[]; headers: HeaderRule[]; protect: ProtectionScope; firewall: Firewall; maintenance: Maintenance; urls: UrlStyle }

/**
 * URL style, like Vercel's trailingSlash and cleanUrls: one permanent redirect (308, query kept) so every page has a
 * single address. "remove" sends /about/ to /about, "add" sends /about to /about/ (never paths whose last part has a
 * dot, like /logo.png); cleanUrls sends /about.html to /about and /docs/index.html to /docs/. The root is never touched.
 */
export type TrailingSlash = "keep" | "remove" | "add";
export interface UrlStyle { trailingSlash: TrailingSlash; cleanUrls: boolean }
export const DEFAULT_URL_STYLE: UrlStyle = { trailingSlash: "keep", cleanUrls: false };
export function urlStyleOf(raw: unknown): UrlStyle {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const t = o.trailingSlash;
  return { trailingSlash: t === "remove" || t === "add" ? t : "keep", cleanUrls: o.cleanUrls === true };
}
function validateUrlStyle(raw: unknown): UrlStyle | null {
  if (raw === undefined) return { ...DEFAULT_URL_STYLE };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const t = o.trailingSlash === undefined ? "keep" : o.trailingSlash;
  if (t !== "keep" && t !== "remove" && t !== "add") return null;
  if (o.cleanUrls !== undefined && typeof o.cleanUrls !== "boolean") return null;
  return { trailingSlash: t, cleanUrls: o.cleanUrls === true };
}
/** One line for the settings: "/about/ goes to /about; /about.html goes to /about". */
export function describeUrlStyle(u: UrlStyle): string {
  const parts: string[] = [];
  if (u.trailingSlash === "remove") parts.push("/about/ goes to /about");
  if (u.trailingSlash === "add") parts.push("/about goes to /about/");
  if (u.cleanUrls) parts.push(`/about.html goes to /about${u.trailingSlash === "add" ? "/" : ""}`);
  return parts.length ? parts.join("; ") : "Addresses are left as visitors type them";
}

export const EMPTY_MAINTENANCE: Maintenance = { environmentIds: [], message: DEFAULT_MAINTENANCE_MESSAGE, allowIps: [] };
export const EMPTY_ROUTING: RoutingRules = { redirects: [], rewrites: [], domainRedirects: [], headers: [], protect: "previews", firewall: { blockIps: [], allowIps: [], rules: [], managed: { ...EMPTY_MANAGED_SETS }, rateLimits: [] }, maintenance: EMPTY_MAINTENANCE, urls: DEFAULT_URL_STYLE };

export type RoutingError = "redirect_invalid" | "too_many_redirects" | "rewrite_invalid" | "too_many_rewrites" | "domain_redirect_invalid" | "too_many_domain_redirects" | "header_invalid" | "too_many_headers" | "protection_invalid" | "password_too_short" | "firewall_invalid" | "maintenance_invalid" | FirewallRulesError | "firewall_managed_invalid" | RateLimitsError | "urls_invalid";

export function maintenanceMessageOk(message: string): boolean {
  return MAINTENANCE_MESSAGE_RE.test(message) && message.trim() === message;
}

/** Saved maintenance settings, tolerant of old JSON (missing means off). Invalid entries are dropped. */
function maintenanceOf(raw: unknown): Maintenance {
  const m = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const environmentIds = Array.isArray(m.environmentIds) ? [...new Set(m.environmentIds.filter((x): x is string => typeof x === "string" && ENV_ID_RE.test(x)))].slice(0, 20) : [];
  const message = typeof m.message === "string" && maintenanceMessageOk(m.message.trim()) ? m.message.trim() : DEFAULT_MAINTENANCE_MESSAGE;
  const allowIps = Array.isArray(m.allowIps) ? m.allowIps.filter((x): x is string => typeof x === "string" && ipRuleOk(x)).slice(0, MAX_MAINTENANCE_IPS) : [];
  return { environmentIds, message, allowIps };
}

/** What the cockpit sends: refuses anything invalid instead of dropping it. An empty message means the default. */
function validateMaintenance(raw: unknown): Maintenance | null {
  if (raw === undefined) return { ...EMPTY_MAINTENANCE };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const m = raw as Record<string, unknown>;
  const ids = m.environmentIds === undefined ? [] : m.environmentIds;
  if (!Array.isArray(ids) || ids.length > 20 || ids.some((x) => typeof x !== "string" || !ENV_ID_RE.test(x))) return null;
  const message = m.message === undefined || m.message === null || (typeof m.message === "string" && !m.message.trim()) ? DEFAULT_MAINTENANCE_MESSAGE : typeof m.message === "string" ? m.message.trim() : null;
  if (message === null || !maintenanceMessageOk(message)) return null;
  const allowIps = cleanIps(m.allowIps);
  if (!allowIps || allowIps.length > MAX_MAINTENANCE_IPS) return null;
  return { environmentIds: [...new Set(ids as string[])], message, allowIps };
}

/** The outside site a rewrite proxies to, or null when it stays inside the app. */
export function rewriteSite(to: string): string | null {
  const m = REWRITE_SITE_RE.exec(to);
  return m ? m[1] : null;
}

export function rewriteOk(r: { from: string; to: string }): boolean {
  if (!FROM_RE.test(r.from) || r.from.includes("//") || r.from.split("/").includes("..")) return false;
  if (r.to.endsWith("*") && !r.from.endsWith("*")) return false;
  if (r.to.startsWith("https://")) {
    const host = rewriteSite(r.to);
    if (!host || PRIVATE_SUFFIXES.some((x) => host === x.slice(1) || host.endsWith(x))) return false;
    const path = r.to.slice(`https://${host}`.length);
    return !path.includes("//") && !path.split("/").includes("..");
  }
  if (!REWRITE_PATH_RE.test(r.to) || r.to.includes("//") || r.to.split("/").includes("..")) return false;
  return r.from !== r.to;
}

function cleanRewrite(v: unknown): Rewrite | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  if (typeof r.from !== "string" || typeof r.to !== "string") return null;
  // Host names are case-insensitive: "https://Docs.Example.com/x" is saved as "https://docs.example.com/x".
  const to = r.to.trim().replace(/^https:\/\/[^/]*/i, (m) => m.toLowerCase());
  return { from: r.from.trim(), to };
}

export function domainRedirectOk(r: { from: string; to: string; status: number }): boolean {
  return DOMAIN_RE.test(r.from) && DOMAIN_RE.test(r.to) && r.from !== r.to && (STATUSES as readonly number[]).includes(r.status);
}

function cleanDomainRedirect(v: unknown): DomainRedirect | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  if (typeof r.from !== "string" || typeof r.to !== "string") return null;
  const status = r.status === undefined ? 308 : Number(r.status);
  return { from: r.from.trim().toLowerCase().replace(/\.$/, ""), to: r.to.trim().toLowerCase().replace(/\.$/, ""), status: status as RedirectStatus };
}

/** One rule per domain, and never a chain: a domain that redirects can't be another rule's destination. */
function domainRedirectSetOk(list: DomainRedirect[]): boolean {
  const froms = new Set(list.map((r) => r.from));
  return froms.size === list.length && list.every((r) => !froms.has(r.to));
}

export function redirectOk(r: { from: string; to: string; status: number }): boolean {
  if (!FROM_RE.test(r.from) || !TO_RE.test(r.to) || !(STATUSES as readonly number[]).includes(r.status)) return false;
  if (r.from.includes("//") || r.from.split("/").includes("..")) return false;
  // A "*" in the destination needs one in the source to fill it.
  if (r.to.endsWith("*") && !r.from.endsWith("*")) return false;
  return r.from !== r.to;
}

export function ipRuleOk(ip: string): boolean {
  if (!IP_RE.test(ip)) return false;
  if (!ip.includes(":")) return ip.includes(".");
  const addr = ip.split("/")[0];
  const groups = addr.split(":");
  return addr.split("::").length <= 2 && groups.length >= 3 && groups.length <= 8 && groups.every((g) => g.length <= 4);
}

function cleanIps(v: unknown): string[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > MAX_IP_RULES) return null;
  const out = v.map((x) => (typeof x === "string" ? x.trim().toLowerCase() : ""));
  return out.every(ipRuleOk) ? [...new Set(out)] : null;
}

export function headerOk(h: { path: string; name: string; value: string }): boolean {
  return FROM_RE.test(h.path) && HEADER_NAME_RE.test(h.name) && !RESERVED_HEADERS.has(h.name.toLowerCase()) && HEADER_VALUE_RE.test(h.value) && h.value.trim() === h.value;
}

/** Saved rules (tolerant of old or hand-edited JSON: anything invalid is dropped). */
export function routingOf(raw: unknown): RoutingRules {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const redirects = Array.isArray(o.redirects) ? o.redirects.map(cleanRedirect).filter((r): r is Redirect => r !== null && redirectOk(r)).slice(0, MAX_REDIRECTS) : [];
  const rewrites = Array.isArray(o.rewrites) ? o.rewrites.map(cleanRewrite).filter((r): r is Rewrite => r !== null && rewriteOk(r)).slice(0, MAX_REWRITES) : [];
  const domainRedirects: DomainRedirect[] = [];
  for (const r of Array.isArray(o.domainRedirects) ? o.domainRedirects.map(cleanDomainRedirect) : []) {
    if (r && domainRedirectOk(r) && domainRedirects.length < MAX_DOMAIN_REDIRECTS && domainRedirectSetOk([...domainRedirects, r])) domainRedirects.push(r);
  }
  const headers = Array.isArray(o.headers) ? o.headers.map(cleanHeader).filter((h): h is HeaderRule => h !== null && headerOk(h)).slice(0, MAX_HEADERS) : [];
  const fw = o.firewall && typeof o.firewall === "object" ? (o.firewall as Record<string, unknown>) : {};
  const keep = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && ipRuleOk(x)).slice(0, MAX_IP_RULES) : []);
  return { redirects, rewrites, domainRedirects, headers, protect: o.protect === "non_production" ? "non_production" : "previews", firewall: { blockIps: keep(fw.blockIps), allowIps: keep(fw.allowIps), rules: firewallRulesOf(fw.rules), managed: managedRuleSetsOf(fw.managed), rateLimits: rateLimitsOf(fw.rateLimits).filter((l) => !firewallRulesOf(fw.rules).some((r) => r.id === l.id)) }, maintenance: maintenanceOf(o.maintenance), urls: urlStyleOf(o.urls) };
}

function cleanRedirect(v: unknown): Redirect | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const status = r.status === undefined ? 308 : Number(r.status);
  if (typeof r.from !== "string" || typeof r.to !== "string") return null;
  return { from: r.from.trim(), to: r.to.trim(), status: status as RedirectStatus };
}

function cleanHeader(v: unknown): HeaderRule | null {
  if (!v || typeof v !== "object") return null;
  const h = v as Record<string, unknown>;
  if (typeof h.name !== "string" || typeof h.value !== "string") return null;
  return { path: typeof h.path === "string" && h.path.trim() ? h.path.trim() : "/*", name: h.name.trim(), value: h.value.trim() };
}

/** Validates what the cockpit sends. `password`: undefined keeps the saved one, null or "" removes it. */
export function validateRouting(raw: Record<string, unknown>): { ok: true; rules: RoutingRules; password: string | null | undefined } | { ok: false; error: RoutingError } {
  const redirects = raw.redirects === undefined ? [] : Array.isArray(raw.redirects) ? raw.redirects : null;
  if (!redirects) return { ok: false, error: "redirect_invalid" };
  if (redirects.length > MAX_REDIRECTS) return { ok: false, error: "too_many_redirects" };
  const cleanR = redirects.map(cleanRedirect);
  if (cleanR.some((r) => !r || !redirectOk(r))) return { ok: false, error: "redirect_invalid" };
  const rewrites = raw.rewrites === undefined ? [] : Array.isArray(raw.rewrites) ? raw.rewrites : null;
  if (!rewrites) return { ok: false, error: "rewrite_invalid" };
  if (rewrites.length > MAX_REWRITES) return { ok: false, error: "too_many_rewrites" };
  const cleanW = rewrites.map(cleanRewrite);
  if (cleanW.some((r) => !r || !rewriteOk(r))) return { ok: false, error: "rewrite_invalid" };
  const domainRaw = raw.domainRedirects === undefined ? [] : Array.isArray(raw.domainRedirects) ? raw.domainRedirects : null;
  if (!domainRaw) return { ok: false, error: "domain_redirect_invalid" };
  if (domainRaw.length > MAX_DOMAIN_REDIRECTS) return { ok: false, error: "too_many_domain_redirects" };
  const cleanD = domainRaw.map(cleanDomainRedirect);
  if (cleanD.some((r) => !r || !domainRedirectOk(r)) || !domainRedirectSetOk(cleanD as DomainRedirect[])) return { ok: false, error: "domain_redirect_invalid" };
  const headers = raw.headers === undefined ? [] : Array.isArray(raw.headers) ? raw.headers : null;
  if (!headers) return { ok: false, error: "header_invalid" };
  if (headers.length > MAX_HEADERS) return { ok: false, error: "too_many_headers" };
  const cleanH = headers.map(cleanHeader);
  if (cleanH.some((h) => !h || !headerOk(h))) return { ok: false, error: "header_invalid" };
  const protect = raw.protect === undefined ? "previews" : raw.protect;
  if (protect !== "previews" && protect !== "non_production") return { ok: false, error: "protection_invalid" };
  const fwRaw = raw.firewall === undefined ? {} : raw.firewall && typeof raw.firewall === "object" && !Array.isArray(raw.firewall) ? (raw.firewall as Record<string, unknown>) : null;
  const blockIps = fwRaw ? cleanIps(fwRaw.blockIps) : null;
  const allowIps = fwRaw ? cleanIps(fwRaw.allowIps) : null;
  if (!blockIps || !allowIps) return { ok: false, error: "firewall_invalid" };
  const fwRules = validateFirewallRules(fwRaw?.rules);
  if (!fwRules.ok) return { ok: false, error: fwRules.error };
  const fwManaged = validateManagedRuleSets(fwRaw?.managed);
  if (!fwManaged.ok) return { ok: false, error: fwManaged.error };
  const fwLimits = validateRateLimits(fwRaw?.rateLimits, fwRules.rules.map((r) => r.id));
  if (!fwLimits.ok) return { ok: false, error: fwLimits.error };
  const maintenance = validateMaintenance(raw.maintenance);
  const urls = validateUrlStyle(raw.urls);
  if (!urls) return { ok: false, error: "urls_invalid" };
  if (!maintenance) return { ok: false, error: "maintenance_invalid" };
  let password: string | null | undefined;
  if (raw.password === undefined) password = undefined;
  else if (raw.password === null || raw.password === "") password = null;
  else if (typeof raw.password === "string" && raw.password.length >= MIN_PASSWORD_CHARS && raw.password.length <= 128) password = raw.password;
  else return { ok: false, error: "password_too_short" };
  return { ok: true, rules: { redirects: cleanR as Redirect[], rewrites: cleanW as Rewrite[], domainRedirects: cleanD as DomainRedirect[], headers: cleanH as HeaderRule[], protect, firewall: { blockIps, allowIps, rules: fwRules.rules, managed: fwManaged.sets, rateLimits: fwLimits.limits }, maintenance, urls }, password };
}

/** Whether a slot sits behind the password: previews, folder deployments and release copies always (when one is set), other environments by scope. */
export function protectedSlot(scope: ProtectionScope, kind: string, tier: string | null): boolean {
  if (kind === "preview" || kind === "upload" || kind === "snapshot") return true;
  return scope === "non_production" && tier !== "prod";
}

const BCRYPT_RE = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
/**
 * Automation access: a second sign-in for tests, uptime monitors and link checkers, so they reach password-protected
 * slots without anyone sharing the people's password. Kept in the app's routing JSON beside the rules but never part
 * of RoutingRules (the cockpit never receives the hash). The token itself is shown once and never stored.
 */
export interface AutomationAccess { hash: string; createdAt: string; createdBy: string | null }

export function automationAccessOf(raw: unknown): AutomationAccess | null {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>).automation : null;
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const a = o as Record<string, unknown>;
  if (typeof a.hash !== "string" || !BCRYPT_RE.test(a.hash) || typeof a.createdAt !== "string" || Number.isNaN(Date.parse(a.createdAt))) return null;
  return { hash: a.hash, createdAt: a.createdAt, createdBy: typeof a.createdBy === "string" ? a.createdBy : null };
}

/** What the agent receives for one slot. `basicAuth.automation`: the second sign-in, only where the password applies. */
export interface AgentRouting { domainRedirects: DomainRedirect[]; redirects: Redirect[]; rewrites: Rewrite[]; headers: HeaderRule[]; basicAuth: { user: string; hash: string; automation: { user: string; hash: string } | null } | null; firewall: Firewall; maintenance: { message: string; allowIps: string[] } | null; memberAccess: AgentMemberAccess | null; urls: UrlStyle }

/** Whether a slot serves the maintenance page: an environment's own release, never a preview or a release copy. */
export function inMaintenance(rules: RoutingRules, kind: string, environmentId: string | null): boolean {
  return kind === "release" && Boolean(environmentId) && rules.maintenance.environmentIds.includes(environmentId as string);
}

/**
 * `domains`: the custom domains this slot serves; only redirects away from those go to its server.
 * `member`: sign in with V19, when the app has it on. A protected slot then lets in people of the app's workspace,
 * and the password (and the automation token) still work beside it, so either way in is enough.
 */
export function agentRouting(rules: RoutingRules, passwordHash: string | null, kind: string, tier: string | null, domains: readonly string[] = [], environmentId: string | null = null, automationHash: string | null = null, member: AgentMemberAccess | null = null): AgentRouting {
  const inScope = protectedSlot(rules.protect, kind, tier);
  const automation = automationHash && BCRYPT_RE.test(automationHash) ? { user: AUTOMATION_USER, hash: automationHash } : null;
  const memberAccess = inScope && member ? member : null;
  // With the password: the people's account plus the token. With only sign-in with V19: the token alone, for tests.
  const basicAuth = inScope && passwordHash ? { user: PROTECTION_USER, hash: passwordHash, automation } : memberAccess && automation ? { ...automation, automation: null } : null;
  const maintenance = inMaintenance(rules, kind, environmentId) ? { message: rules.maintenance.message, allowIps: rules.maintenance.allowIps } : null;
  return { domainRedirects: rules.domainRedirects.filter((r) => domains.includes(r.from)), redirects: rules.redirects, rewrites: rules.rewrites, headers: rules.headers, firewall: rules.firewall, basicAuth, maintenance, memberAccess, urls: rules.urls };
}

/** Short description of a change, for the audit log. */
export function describeRouting(rules: RoutingRules, passwordSet: boolean): string {
  const parts = [`${rules.redirects.length} redirect${rules.redirects.length === 1 ? "" : "s"}`];
  if (rules.domainRedirects.length) parts.push(`${rules.domainRedirects.length} domain redirect${rules.domainRedirects.length === 1 ? "" : "s"}`);
  if (rules.rewrites.length) parts.push(`${rules.rewrites.length} rewrite${rules.rewrites.length === 1 ? "" : "s"}`);
  parts.push(`${rules.headers.length} header rule${rules.headers.length === 1 ? "" : "s"}`);
  const ipRules = rules.firewall.blockIps.length + rules.firewall.allowIps.length;
  if (ipRules) parts.push(`${ipRules} IP rule${ipRules === 1 ? "" : "s"}`);
  const fwRules = rules.firewall.rules.length;
  if (fwRules) parts.push(`${fwRules} firewall rule${fwRules === 1 ? "" : "s"}`);
  const limits = rules.firewall.rateLimits.length;
  if (limits) parts.push(`${limits} rate limit${limits === 1 ? "" : "s"}`);
  const sets = managedSetsOn(rules.firewall.managed);
  if (sets) parts.push(`${sets} protection set${sets === 1 ? "" : "s"} on`);
  if (rules.urls.trailingSlash !== "keep") parts.push(rules.urls.trailingSlash === "remove" ? "trailing slashes removed" : "trailing slashes added");
  if (rules.urls.cleanUrls) parts.push("clean URLs");
  const down = rules.maintenance.environmentIds.length;
  if (down) parts.push(`maintenance mode on in ${down} environment${down === 1 ? "" : "s"}`);
  parts.push(passwordSet ? `password on ${rules.protect === "previews" ? "previews" : "previews and non-production environments"}` : "no password");
  return parts.join(", ");
}
