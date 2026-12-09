/**
 * Sign in with V19 for protected addresses (previews, folder deployments, release copies and, by the app's scope,
 * non-production environments). Instead of a shared password, a visitor is sent to V19, signs in as themselves,
 * and only people in the app's workspace get back in. Pure apart from node:crypto.
 *
 * The hand-off:
 *   1. The app's server has no valid cookie for the address, so it sends the visitor to
 *      `<V19>/api/hosting/access?app&slot&host&next`.
 *   2. V19 checks the session with every workspace rule (session length, sign-outs, company sign-in, IP allow list),
 *      that the person is in the app's workspace, that the address belongs to that app and slot, then returns them to
 *      `https://<host>/.v19/access?t=<hand-off token>&next=<path>`. The token lives 2 minutes.
 *   3. The server checks the token and sets its own cookie (`__Host-v19access`, 12 hours) for that address only.
 *
 * Tokens are `<base64url JSON>.<base64url HMAC-SHA256>`, signed with a key derived per app and per "version": signing
 * everyone out bumps the version, so every cookie stops at the next server check-in. The agent checks the same format
 * (deploy/hosting/agent.mjs keeps its own copy; it has no imports).
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const MEMBER_ACCESS_COOKIE = "__Host-v19access";
export const HANDOFF_SECONDS = 120;
export const COOKIE_SECONDS = 12 * 3600;
const APP_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SLOT_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** The app's setting, kept in its routing JSON beside the rules (like the automation token). */
export interface MemberSignIn { on: true; version: number; changedAt: string; changedBy: string | null }

export function memberSignInOf(raw: unknown): MemberSignIn | null {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>).memberSignIn : null;
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const m = o as Record<string, unknown>;
  if (m.on !== true || !Number.isInteger(m.version) || (m.version as number) < 1 || typeof m.changedAt !== "string" || Number.isNaN(Date.parse(m.changedAt))) return null;
  return { on: true, version: m.version as number, changedAt: m.changedAt, changedBy: typeof m.changedBy === "string" ? m.changedBy : null };
}

/**
 * The last version used, on or off. Versions only go up: switching on again, or signing everyone out, starts a new one,
 * so a cookie from before never works again.
 */
export function memberSignInVersionOf(raw: unknown): number {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>).memberSignIn : null;
  const v = o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, unknown>).version : 0;
  return Number.isInteger(v) && (v as number) > 0 ? (v as number) : 0;
}

/** Where the signing secret comes from; without one (16+ characters) sign-in with V19 is unavailable and fails closed. */
export function memberAccessSecret(env: Record<string, string | undefined> = process.env): string | null {
  const s = env.HOSTING_ACCESS_SECRET?.trim() || env.NEXTAUTH_SECRET?.trim() || env.AUTH_SECRET?.trim();
  return s && s.length >= 16 ? s : null;
}

/** The app's key for one version: derived, never stored. Its servers receive it with the routing. */
export function memberAccessKey(secret: string, appId: string, version: number): string {
  return createHmac("sha256", secret).update(`v19-hosting-member-access:v1:${appId}:${version}`).digest("base64url");
}

/** What the agent receives for a slot: the key, or `key: null` when V19 can't sign (then the server lets nobody in). */
export interface AgentMemberAccess { appId: string; version: number; key: string | null }

export interface AccessToken { t: "h" | "c" | "s"; a: string; s: string; h: string; v: number; e: number }

const mac = (key: string, body: string) => createHmac("sha256", key).update(body).digest("base64url");

export function signAccess(key: string, payload: AccessToken): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${mac(key, body)}`;
}

/** Opens a token only when the signature, kind, app, slot, address, version and time all match. */
export function openAccess(key: string, token: unknown, want: { t: "h" | "c" | "s"; a: string; s: string; h: string; v: number }, nowSeconds: number): boolean {
  if (typeof token !== "string" || token.length > 1_000) return false;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return false;
  const expected = Buffer.from(mac(key, body));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return false;
  let p: Record<string, unknown>;
  try { p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>; } catch { return false; }
  return p.t === want.t && p.a === want.a && p.s === want.s && p.h === want.h && p.v === want.v && typeof p.e === "number" && p.e > nowSeconds;
}

/** Only a path on the same address comes back as "next"; anything else lands on "/". */
export function safeNext(raw: unknown): string {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//") || raw.length > 2_000 || /[\\\x00-\x20\x7f]/.test(raw)) return "/";
  return raw.startsWith("/.v19/") ? "/" : raw;
}

export interface AccessRequest { appId: string; slot: string; host: string; next: string }

/** Reads the query V19 receives; `null` when anything is malformed. */
export function accessRequestOf(q: { get(name: string): string | null }): AccessRequest | null {
  const appId = q.get("app") ?? "";
  const slot = q.get("slot") ?? "";
  const host = (q.get("host") ?? "").toLowerCase();
  if (!APP_ID_RE.test(appId) || !SLOT_RE.test(slot) || !HOST_RE.test(host)) return null;
  return { appId, slot, host, next: safeNext(q.get("next")) };
}

export type AccessRefusal = "not_member" | "app_not_found" | "member_sign_in_off" | "address_not_for_app" | "sign_in_unavailable";

/** What V19 decides once the person is signed in. Order matters: nothing about the app is said to someone outside it. */
export function accessDecision(f: { appFound: boolean; sameWorkspace: boolean; memberSignInOn: boolean; hostBelongs: boolean; secretSet: boolean }): { ok: true } | { ok: false; refusal: AccessRefusal } {
  if (!f.appFound) return { ok: false, refusal: "app_not_found" };
  if (!f.sameWorkspace) return { ok: false, refusal: "not_member" };
  if (!f.memberSignInOn) return { ok: false, refusal: "member_sign_in_off" };
  if (!f.hostBelongs) return { ok: false, refusal: "address_not_for_app" };
  if (!f.secretSet) return { ok: false, refusal: "sign_in_unavailable" };
  return { ok: true };
}

export const ACCESS_REFUSAL_TEXT: Record<AccessRefusal, string> = {
  app_not_found: "This address isn't open to your V19 account. If you should have access, ask the app's owner to add you to their workspace, or switch to that workspace in V19 and open the address again.",
  not_member: "This address isn't open to your V19 account. If you should have access, ask the app's owner to add you to their workspace, or switch to that workspace in V19 and open the address again.",
  member_sign_in_off: "Signing in with V19 is switched off for this app. Ask its owner for the preview password.",
  address_not_for_app: "This address doesn't belong to that app, so V19 won't send you there.",
  sign_in_unavailable: "Signing in with V19 isn't available right now. Try again in a few minutes.",
};
