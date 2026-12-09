/**
 * Where an API key is called from. Every authenticated call records its source address in its
 * UsageEvent (lib/security/authenticateApiKey.ts, `metadata.ip`, from December 9, 2026). This pure
 * kernel turns those rows into one line per key and, when the key is called from a small, steady set
 * of addresses and has no allow list yet, a suggested allow list of exactly those addresses.
 *
 * Honesty rules:
 * - Only calls with a recorded address count; older calls have none and are never guessed at.
 * - A suggestion needs at least MIN_CALLS calls over at least MIN_SPAN_DAYS days, and at most
 *   MAX_SUGGESTED addresses; a key called from many addresses (hosted CI runners) gets none.
 * - It never says a list is safe: a job running less often than the window may call from elsewhere.
 */
import { isIP } from "node:net";

export const SOURCE_WINDOW_DAYS = 30;
export const SOURCE_MIN_CALLS = 20;
export const SOURCE_MIN_SPAN_DAYS = 7;
export const SOURCE_MAX_SUGGESTED = 5;
/** Addresses seen this recently must stay allowed unless the person confirms. */
export const SOURCE_RECENT_DAYS = 7;

export type SourceCall = { ip: string; count: number; firstAt: string; lastAt: string };
export type KeySourceAddress = { ip: string; count: number; lastAt: string };

export type KeySources = {
  days: number;
  calls: number;
  addresses: KeySourceAddress[];
  /** The key already has an allow list. */
  restricted: boolean;
  /** Addresses (as /32 or /128) to allow; null when none is suggested. */
  suggestion: string[] | null;
  reason: "restricted" | "no_calls" | "too_few_calls" | "too_short" | "many_addresses" | null;
};

const DAY = 86_400_000;

/** Strips the IPv4-mapped IPv6 prefix so one caller isn't counted twice; null when not an address. */
export function plainIp(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  let ip = raw.trim().toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (mapped) ip = mapped[1];
  return isIP(ip) ? ip : null;
}

export function exactCidr(ip: string): string {
  return `${ip}/${isIP(ip) === 4 ? 32 : 128}`;
}

export function keySources(input: { allowedCidrs: readonly string[]; calls: readonly SourceCall[]; now: number }): KeySources {
  const merged = new Map<string, { count: number; firstAt: number; lastAt: number }>();
  for (const c of input.calls) {
    const ip = plainIp(c.ip);
    const first = Date.parse(c.firstAt);
    const last = Date.parse(c.lastAt);
    if (!ip || !Number.isFinite(first) || !Number.isFinite(last) || c.count <= 0) continue;
    const cur = merged.get(ip);
    if (cur) { cur.count += c.count; cur.firstAt = Math.min(cur.firstAt, first); cur.lastAt = Math.max(cur.lastAt, last); }
    else merged.set(ip, { count: c.count, firstAt: first, lastAt: last });
  }
  const addresses = [...merged.entries()]
    .map(([ip, v]) => ({ ip, count: v.count, lastAt: new Date(v.lastAt).toISOString() }))
    .sort((a, b) => (a.lastAt === b.lastAt ? b.count - a.count : a.lastAt < b.lastAt ? 1 : -1));
  const calls = addresses.reduce((n, a) => n + a.count, 0);
  const restricted = input.allowedCidrs.length > 0;
  const base = { days: SOURCE_WINDOW_DAYS, calls, addresses, restricted };
  if (restricted) return { ...base, suggestion: null, reason: "restricted" };
  if (calls === 0) return { ...base, suggestion: null, reason: "no_calls" };
  if (addresses.length > SOURCE_MAX_SUGGESTED) return { ...base, suggestion: null, reason: "many_addresses" };
  if (calls < SOURCE_MIN_CALLS) return { ...base, suggestion: null, reason: "too_few_calls" };
  const earliest = Math.min(...[...merged.values()].map((v) => v.firstAt));
  if (input.now - earliest < SOURCE_MIN_SPAN_DAYS * DAY) return { ...base, suggestion: null, reason: "too_short" };
  return { ...base, suggestion: addresses.map((a) => exactCidr(a.ip)).sort(), reason: null };
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** One plain line for the key list; null when there is nothing worth saying. */
export function keySourcesLine(s: KeySources): string | null {
  if (s.calls === 0) return s.restricted ? null : `No call in the last ${s.days} days has a recorded address yet.`;
  const n = s.addresses.length;
  const from = n <= SOURCE_MAX_SUGGESTED ? list(s.addresses.map((a) => a.ip)) : `${n} different addresses`;
  const base = `Called from ${from} in the last ${s.days} days.`;
  if (s.reason === "many_addresses") return `${base} That many usually means shared CI runners, so no fixed list is suggested.`;
  if (s.reason === "too_few_calls" || s.reason === "too_short") return `${base} Too little use so far to suggest an allow list.`;
  return base;
}

/**
 * Which recently seen addresses a proposed allow list would shut out. Pure: the caller passes the
 * matcher (lib/security/ipAllowlist.ts ipAllowed) so this file stays free of runtime dependencies.
 */
export function addressesShutOut(
  cidrs: readonly string[],
  calls: readonly SourceCall[],
  now: number,
  allowed: (cidrs: readonly string[], ip: string) => boolean,
): string[] {
  if (cidrs.length === 0) return [];
  const since = now - SOURCE_RECENT_DAYS * DAY;
  const out = new Set<string>();
  for (const c of calls) {
    const ip = plainIp(c.ip);
    const last = Date.parse(c.lastAt);
    if (!ip || !Number.isFinite(last) || last < since) continue;
    if (!allowed(cidrs, ip)) out.add(ip);
  }
  return [...out].sort();
}
