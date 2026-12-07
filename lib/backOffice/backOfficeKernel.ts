/**
 * Back office lock: the pure rules shared by proxy.ts (every request) and the server gate
 * (every founder/admin page and API call). No I/O here; the caller passes env, cookies and time.
 *
 * Layers, outermost first:
 *   1. Hidden entrance. /founder, /admin, /api/founder, /api/admin and /back-office return the
 *      site's ordinary 404 unless this browser carries an "entry" cookie, which is only set by
 *      visiting /<secret>/founder (or /<secret>/admin). The secret is BACK_OFFICE_PATH_SECRET, or,
 *      when unset, derived from NEXTAUTH_SECRET. This is defense in depth, not the lock itself.
 *   2. Optional network allow list (BACK_OFFICE_IP_ALLOWLIST): other addresses get the 404 too.
 *   3. Owner-only sign-in (ADMIN_EMAILS), checked on the server for every page and API call.
 *   4. Step-up: a passkey (or the recovery email code) within the last BACK_OFFICE_STEP_UP_MINUTES,
 *      bound to the signed-in email and this browser.
 *   5. Rate limits, an audit row for every attempt, and an email to the owner on refusals.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const ENTRY_COOKIE = "v19_bo_entry";
export const STEP_UP_COOKIE = "v19_bo_stepup";
/** Entry cookie lifetime. Long on purpose: it only hides paths; the passkey is the lock. */
export const ENTRY_TTL_SECONDS = 30 * 24 * 60 * 60;
export const DEFAULT_STEP_UP_MINUTES = 30;
export const MAX_STEP_UP_MINUTES = 120;

export type BackOfficeEnv = Readonly<Record<string, string | undefined>>;

const SECRET_SHAPE = /^[A-Za-z0-9_-]{32,128}$/;
const BACK_OFFICE_ROOTS = ["/founder", "/admin", "/api/founder", "/api/admin", "/back-office", "/api/back-office"] as const;

/** Cookie name: the __Host- prefix (Secure, Path=/, no Domain) whenever the site runs on https. */
export function cookieName(base: string, secure: boolean): string {
  return secure ? `__Host-${base}` : base;
}

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

/** The secret path segment, or null when neither BACK_OFFICE_PATH_SECRET nor NEXTAUTH_SECRET is usable (then everything stays hidden). */
export function backOfficePathSecret(env: BackOfficeEnv): string | null {
  const explicit = env.BACK_OFFICE_PATH_SECRET?.trim();
  if (explicit) return SECRET_SHAPE.test(explicit) ? explicit : null;
  const base = env.NEXTAUTH_SECRET?.trim();
  if (!base || base.length < 16) return null;
  return b64url(createHmac("sha256", base).update("v19-back-office-path-v1").digest()).slice(0, 40);
}

/** Signing key for back-office cookies. Separate from the path, so knowing the path doesn't forge a cookie. */
export function backOfficeSigningKey(env: BackOfficeEnv): Buffer | null {
  const base = env.NEXTAUTH_SECRET?.trim();
  const path = backOfficePathSecret(env);
  if (!base || !path) return null;
  return createHmac("sha256", base).update(`v19-back-office-cookies-v1|${path}`).digest();
}

export function isBackOfficePath(pathname: string): boolean {
  return BACK_OFFICE_ROOTS.some((root) => pathname === root || pathname.startsWith(`${root}/`));
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * "/<secret>", "/<secret>/founder/…" or "/<secret>/admin/…" → the real path to open; anything else → null.
 * Only founder and admin pages can be entered this way; never an API path.
 */
export function parseEntryPath(pathname: string, secret: string | null): string | null {
  if (!secret) return null;
  const match = /^\/([^/]+)(\/.*)?$/.exec(pathname);
  if (!match || !safeEqual(match[1], secret)) return null;
  const rest = match[2] ?? "";
  if (rest === "" || rest === "/") return "/founder";
  if (!/^\/(founder|admin)(\/[A-Za-z0-9._~%/-]*)?$/.test(rest) || rest.includes("//") || rest.includes("/..")) return null;
  return rest;
}

function sign(key: Buffer, payload: string): string {
  return b64url(createHmac("sha256", key).update(payload).digest());
}

/** Entry cookie value: "<expiresAtSeconds>.<mac>". */
export function mintEntryToken(key: Buffer, nowMs: number): string {
  const exp = Math.floor(nowMs / 1000) + ENTRY_TTL_SECONDS;
  return `${exp}.${sign(key, `entry|${exp}`)}`;
}

export function verifyEntryToken(key: Buffer | null, token: string | undefined | null, nowMs: number): boolean {
  if (!key || !token) return false;
  const m = /^(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return false;
  const exp = Number(m[1]);
  if (exp * 1000 <= nowMs || exp * 1000 > nowMs + (ENTRY_TTL_SECONDS + 60) * 1000) return false;
  return safeEqual(m[2], sign(key, `entry|${exp}`));
}

export function stepUpMinutes(env: BackOfficeEnv): number {
  const n = Number.parseInt(env.BACK_OFFICE_STEP_UP_MINUTES ?? "", 10);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_STEP_UP_MINUTES;
  return Math.min(n, MAX_STEP_UP_MINUTES);
}

export function hashForBinding(value: string): string {
  return b64url(createHash("sha256").update(value).digest()).slice(0, 22);
}

export type StepUpMethod = "passkey" | "recovery";

/** Step-up cookie value: "<expiresAt>.<method>.<emailHash>.<agentHash>.<mac>". Bound to the email and the browser. */
export function mintStepUpToken(key: Buffer, input: { email: string; userAgent: string; method: StepUpMethod; nowMs: number; minutes: number }): string {
  const exp = Math.floor(input.nowMs / 1000) + input.minutes * 60;
  const body = `${exp}.${input.method}.${hashForBinding(input.email.trim().toLowerCase())}.${hashForBinding(input.userAgent)}`;
  return `${body}.${sign(key, `stepup|${body}`)}`;
}

/** With `email: null` (proxy.ts, which doesn't read the session) only the signature, expiry and browser binding are checked. */
export function verifyStepUpToken(key: Buffer | null, token: string | undefined | null, input: { email: string | null; userAgent: string; nowMs: number; minutes: number }): { ok: true; method: StepUpMethod; expiresAtMs: number } | { ok: false } {
  if (!key || !token) return { ok: false };
  const m = /^(\d{10})\.(passkey|recovery)\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return { ok: false };
  const exp = Number(m[1]) * 1000;
  if (exp <= input.nowMs || exp > input.nowMs + (input.minutes * 60 + 60) * 1000) return { ok: false };
  if (input.email !== null && !safeEqual(m[3], hashForBinding(input.email.trim().toLowerCase()))) return { ok: false };
  if (!safeEqual(m[4], hashForBinding(input.userAgent))) return { ok: false };
  const body = `${m[1]}.${m[2]}.${m[3]}.${m[4]}`;
  if (!safeEqual(m[5], sign(key, `stepup|${body}`))) return { ok: false };
  return { ok: true, method: m[2] as StepUpMethod, expiresAtMs: exp };
}

/** Parsed BACK_OFFICE_IP_ALLOWLIST: empty = any network. Invalid text fails closed (nobody matches). */
export function backOfficeAllowlist(env: BackOfficeEnv, parse: (input: string) => { ok: true; cidrs: string[] } | { ok: false }): { cidrs: string[]; invalid: boolean } {
  const raw = env.BACK_OFFICE_IP_ALLOWLIST?.trim();
  if (!raw) return { cidrs: [], invalid: false };
  const parsed = parse(raw);
  return parsed.ok ? { cidrs: parsed.cidrs, invalid: false } : { cidrs: [], invalid: true };
}

/** Cron calls must carry "Authorization: Bearer <CRON_SECRET>". No secret configured = refused. Constant-time compare. */
export function cronAuthorized(authorization: string | null | undefined, cronSecret: string | undefined): boolean {
  const secret = cronSecret?.trim();
  if (!secret) return false;
  return safeEqual(authorization ?? "", `Bearer ${secret}`);
}

export type ProxyDecision =
  | { kind: "pass" }
  | { kind: "hide"; reason: "no_entry" | "network" | "not_configured" | "cron_unauthorized" | "locked" }
  | { kind: "enter"; target: string; entryToken: string };

/**
 * What proxy.ts does with a request. `ipAllowed` is supplied by the caller so this file stays free
 * of node:net. Public paths always pass untouched.
 */
export function backOfficeProxyDecision(input: {
  pathname: string;
  env: BackOfficeEnv;
  entryCookie: string | undefined;
  /** Step-up cookie and user agent: founder/admin APIs also need a fresh passkey unlock. */
  stepUpCookie?: string;
  userAgent?: string;
  authorization: string | null;
  networkAllowed: boolean;
  nowMs: number;
}): ProxyDecision {
  const { pathname, env } = input;
  if (pathname === "/api/cron" || pathname.startsWith("/api/cron/")) {
    return cronAuthorized(input.authorization, env.CRON_SECRET) ? { kind: "pass" } : { kind: "hide", reason: "cron_unauthorized" };
  }
  const secret = backOfficePathSecret(env);
  const target = parseEntryPath(pathname, secret);
  if (target) {
    const key = backOfficeSigningKey(env);
    if (!key) return { kind: "hide", reason: "not_configured" };
    if (!input.networkAllowed) return { kind: "hide", reason: "network" };
    return { kind: "enter", target, entryToken: mintEntryToken(key, input.nowMs) };
  }
  if (!isBackOfficePath(pathname)) return { kind: "pass" };
  const key = backOfficeSigningKey(env);
  if (!key) return { kind: "hide", reason: "not_configured" };
  if (!input.networkAllowed) return { kind: "hide", reason: "network" };
  if (!verifyEntryToken(key, input.entryCookie, input.nowMs)) return { kind: "hide", reason: "no_entry" };
  const isLockedApi = /^\/api\/(founder|admin)(\/|$)/.test(pathname);
  if (isLockedApi && !verifyStepUpToken(key, input.stepUpCookie, { email: null, userAgent: input.userAgent ?? "", nowMs: input.nowMs, minutes: stepUpMinutes(env) }).ok) return { kind: "hide", reason: "locked" };
  return { kind: "pass" };
}

/** The address to give the owner (emails, the cockpit menu). Null when the back office is not configured. */
export function backOfficeEntryUrl(env: BackOfficeEnv, path = "/founder", origin = "https://visionxixlabs.com"): string | null {
  const secret = backOfficePathSecret(env);
  if (!secret) return null;
  const clean = path.startsWith("/founder") || path.startsWith("/admin") ? path : "/founder";
  return `${origin.replace(/\/$/, "")}/${secret}${clean}`;
}

/** Rewrites plain https://visionxixlabs.com/founder… links in an owner email to the private entrance. */
export function withBackOfficeLinks(text: string, env: BackOfficeEnv): string {
  const secret = backOfficePathSecret(env);
  if (!secret) return text;
  return text.replace(/https:\/\/visionxixlabs\.com\/(founder|admin)(?=[/?#\s)]|$)/g, (_m, root: string) => `https://visionxixlabs.com/${secret}/${root}`);
}
