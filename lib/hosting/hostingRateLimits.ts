/**
 * Rate limiting rules: at most N requests per visitor address in a time window to a path (optionally only some
 * methods). Over the limit the request is refused with 429 and Retry-After, or only counted ("log") so a limit can be
 * watched before it refuses anyone. Pure: no I/O. The server agent counts the requests itself (in memory, per
 * environment, per address) and checks every value again before it writes Caddy configuration.
 */
import { FIREWALL_METHODS, FIREWALL_RULE_ID_RE, MANAGED_SET_IDS, MAX_RATE_LIMITS, type FirewallMethod, type FirewallRuleHits } from "@/lib/hosting/hostingFirewallRules";

export { MAX_RATE_LIMITS };
export const RATE_LIMIT_WINDOWS = [10, 60, 600] as const;
export type RateLimitWindow = (typeof RATE_LIMIT_WINDOWS)[number];
export const MAX_RATE_LIMIT_REQUESTS = 10_000;
export type RateLimitAction = "deny" | "log";
export interface RateLimitRule { id: string; name: string; action: RateLimitAction; path: string; methods: FirewallMethod[]; limit: number; windowSeconds: RateLimitWindow }

/** Rate limits share the firewall's id space ("r…"), so their counts travel with the firewall's hits. */
export const RATE_LIMIT_ID_RE = FIREWALL_RULE_ID_RE;
const NAME_RE = /^[A-Za-z0-9 ._,:;()/+&'-]{1,60}$/;
const PATH_RE = /^\/[A-Za-z0-9._~\/-]{0,200}(\*)?$/;
const RESERVED = new Set(Object.values(MANAGED_SET_IDS));

export const WINDOW_LABEL: Record<RateLimitWindow, string> = { 10: "10 seconds", 60: "minute", 600: "10 minutes" };

function pathOk(p: string): boolean {
  return PATH_RE.test(p) && !p.includes("//") && !p.split("/").includes("..");
}

export function cleanRateLimit(v: unknown): RateLimitRule | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id : "";
  const name = typeof r.name === "string" ? r.name.trim() : "";
  if (!RATE_LIMIT_ID_RE.test(id) || RESERVED.has(id) || !NAME_RE.test(name)) return null;
  const action = r.action === undefined ? "deny" : r.action;
  if (action !== "deny" && action !== "log") return null;
  const path = typeof r.path === "string" ? r.path.trim() : "";
  if (!pathOk(path)) return null;
  const rawMethods = r.methods === undefined || r.methods === null ? [] : Array.isArray(r.methods) ? r.methods : null;
  if (!rawMethods) return null;
  const methods: FirewallMethod[] = [];
  for (const m of rawMethods) {
    const up = typeof m === "string" ? m.trim().toUpperCase() : "";
    if (!(FIREWALL_METHODS as readonly string[]).includes(up)) return null;
    if (!methods.includes(up as FirewallMethod)) methods.push(up as FirewallMethod);
  }
  const limit = r.limit;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_RATE_LIMIT_REQUESTS) return null;
  const windowSeconds = r.windowSeconds;
  if (!(RATE_LIMIT_WINDOWS as readonly unknown[]).includes(windowSeconds)) return null;
  return { id, name, action, path, methods, limit, windowSeconds: windowSeconds as RateLimitWindow };
}

/** Saved limits, tolerant: anything invalid or repeated is dropped. */
export function rateLimitsOf(raw: unknown): RateLimitRule[] {
  const out: RateLimitRule[] = [];
  for (const v of Array.isArray(raw) ? raw : []) {
    const r = cleanRateLimit(v);
    if (r && !out.some((x) => x.id === r.id) && out.length < MAX_RATE_LIMITS) out.push(r);
  }
  return out;
}

export type RateLimitsError = "rate_limit_invalid" | "too_many_rate_limits";
/** What the cockpit sends: every limit valid, ids unique (also against the firewall rules' ids), or nothing is saved. */
export function validateRateLimits(raw: unknown, takenIds: string[] = []): { ok: true; limits: RateLimitRule[] } | { ok: false; error: RateLimitsError } {
  if (raw === undefined || raw === null) return { ok: true, limits: [] };
  if (!Array.isArray(raw)) return { ok: false, error: "rate_limit_invalid" };
  if (raw.length > MAX_RATE_LIMITS) return { ok: false, error: "too_many_rate_limits" };
  const limits = raw.map(cleanRateLimit);
  if (limits.some((r) => !r)) return { ok: false, error: "rate_limit_invalid" };
  const ids = new Set(limits.map((r) => r!.id));
  if (ids.size !== limits.length || takenIds.some((t) => ids.has(t))) return { ok: false, error: "rate_limit_invalid" };
  return { ok: true, limits: limits as RateLimitRule[] };
}

/** One plain sentence: "At most 10 POST requests a minute to /api/login from each address; refuse the rest". */
export function describeRateLimit(r: RateLimitRule): string {
  const what = r.methods.length ? `${r.methods.join(", ")} requests` : `request${r.limit === 1 ? "" : "s"}`;
  const where = r.path.endsWith("*") ? `to anything under ${r.path.slice(0, -1) || "/"}` : `to ${r.path}`;
  const per = r.windowSeconds === 60 ? "a minute" : `per ${WINDOW_LABEL[r.windowSeconds]}`;
  return `At most ${r.limit.toLocaleString("en-US")} ${what} ${per} ${where} from each address; ${r.action === "deny" ? "refuse the rest with 429" : "only count the rest"}`;
}

/** One line for a limit's activity over the last 24 hours. Counts are requests over the limit. */
export function rateLimitHitsLine(action: RateLimitAction, hits: FirewallRuleHits | undefined, now: Date): string {
  if (!hits || !hits.count) return "Nobody went over the limit in the last 24 hours.";
  const n = `${hits.count.toLocaleString("en-US")} request${hits.count === 1 ? "" : "s"}`;
  const min = hits.lastAt ? Math.max(0, Math.round((now.getTime() - Date.parse(hits.lastAt)) / 60_000)) : null;
  const ago = min === null ? null : min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} hour${Math.round(min / 60) === 1 ? "" : "s"} ago`;
  return `${action === "deny" ? `Refused ${n} over the limit` : `${n} went over the limit (counted only)`} in the last 24 hours${ago ? `, last ${ago}` : ""}.`;
}

/**
 * The agent's counting, the same rules as deploy/hosting/agent.mjs (a test keeps them equal): a fixed window per
 * environment, limit and address. Returns whether this request is over the limit and how many seconds until the
 * window starts again.
 */
export function countRequest(counters: Map<string, { start: number; n: number }>, key: string, limit: number, windowSeconds: number, nowMs: number): { over: boolean; retryAfter: number } {
  const c = counters.get(key);
  const windowMs = windowSeconds * 1000;
  if (!c || nowMs - c.start >= windowMs) {
    counters.set(key, { start: nowMs, n: 1 });
    return { over: 1 > limit, retryAfter: windowSeconds };
  }
  c.n++;
  return { over: c.n > limit, retryAfter: Math.max(1, Math.ceil((c.start + windowMs - nowMs) / 1000)) };
}
