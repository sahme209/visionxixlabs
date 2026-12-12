/**
 * Which of an API key's permissions it actually used. Pure: no I/O, no clock.
 *
 * Every authenticated API call records the one permission it needed (UsageEvent "api_v1_call",
 * metadata.requiredScope, written by lib/security/authenticateApiKey.ts). From those, for one key:
 *   - each permission it holds is used (it covered at least one recorded call) or has no recorded use,
 *   - the narrowest list that keeps every recorded call working is exactly the permissions the calls
 *     needed (a wildcard such as "deploy:*" or "*" becomes the concrete permissions behind it).
 * "No recorded use" never means "never needed": a job that runs less often than the window looks unused.
 * Nothing is judged for a key younger than MIN_AGE_DAYS, or one with no recorded calls at all (that is
 * key lifelines' "unused, revoke it" case).
 *
 * The rotate route uses narrowerScopes to check a requested list is only ever narrower, never wider.
 */
import { assertScope, isValidScope, type ApiKeyScope, type RequiredScope } from "./apiKeyScope";

export const SCOPE_USE_WINDOW_DAYS = 90;
export const MIN_AGE_DAYS = 30;
const DAY = 86_400_000;

export interface ScopeCall { scope: string; lastAt: string }

export interface KeyScopeUse {
  judged: boolean;
  /** Why nothing is said, when judged is false. */
  reason?: "too_new" | "no_calls";
  /** Days of history behind the verdict (the window, or the key's age when younger). */
  days: number;
  /** Held permissions with no recorded use. */
  unused: ApiKeyScope[];
  /** Held permissions that covered a recorded call, with the most recent one. */
  used: { scope: ApiKeyScope; lastAt: string }[];
  /** The narrowest list keeping every recorded call working; null when the key already holds just that. */
  suggestion: RequiredScope[] | null;
}

const isRequired = (s: string): s is RequiredScope => isValidScope(s) && s !== "*" && !s.endsWith(":*");

export function keyScopeUse(input: { scopes: readonly string[]; createdAt: string; calls: readonly ScopeCall[]; now: number }): KeyScopeUse {
  const held = input.scopes.filter(isValidScope);
  const age = Math.max(0, Math.floor((input.now - Date.parse(input.createdAt)) / DAY));
  const days = Math.min(SCOPE_USE_WINDOW_DAYS, age);
  const none = (reason: KeyScopeUse["reason"]): KeyScopeUse => ({ judged: false, reason, days, unused: [], used: [], suggestion: null });
  if (age < MIN_AGE_DAYS) return none("too_new");
  // Only calls this key's permissions allowed count (a call recorded under a permission it no longer holds can't).
  const calls = input.calls.filter((c) => isRequired(c.scope) && assertScope(c.scope, held).allowed);
  if (!calls.length) return none("no_calls");

  const latest = new Map<RequiredScope, string>();
  for (const c of calls) {
    const prev = latest.get(c.scope as RequiredScope);
    if (!prev || c.lastAt > prev) latest.set(c.scope as RequiredScope, c.lastAt);
  }
  const used: KeyScopeUse["used"] = [];
  const unused: ApiKeyScope[] = [];
  for (const h of held) {
    let last: string | null = null;
    for (const [req, at] of latest) if (assertScope(req, [h]).allowed && (!last || at > last)) last = at;
    if (last) used.push({ scope: h, lastAt: last }); else unused.push(h);
  }
  const needed = [...latest.keys()].sort();
  const same = needed.length === held.length && needed.every((s) => held.includes(s));
  return { judged: true, days, unused, used, suggestion: same ? null : needed };
}

/** A requested list is acceptable only when every entry is a concrete permission the old key already allows. */
export function narrowerScopes(oldScopes: readonly string[], requested: unknown): { ok: true; scopes: RequiredScope[] } | { ok: false } {
  if (!Array.isArray(requested) || requested.length === 0 || requested.length > 64) return { ok: false };
  const held = oldScopes.filter(isValidScope);
  const out: RequiredScope[] = [];
  for (const s of requested) {
    if (typeof s !== "string" || !isRequired(s) || !assertScope(s, held).allowed) return { ok: false };
    if (!out.includes(s)) out.push(s);
  }
  return { ok: true, scopes: out.sort() };
}

/** One plain line for a key's row. */
export function scopeUseLine(u: KeyScopeUse): string | null {
  if (!u.judged) return null;
  if (!u.suggestion) return `Used every permission it has in the last ${u.days} days.`;
  const n = u.suggestion.length;
  return `Its calls in the last ${u.days} days needed ${n} permission${n === 1 ? "" : "s"}: ${u.suggestion.join(", ")}.${u.unused.length ? ` No recorded use of ${u.unused.join(", ")}.` : ""}`;
}
