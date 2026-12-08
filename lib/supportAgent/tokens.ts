/**
 * Signed, expiring tokens for V19 Support. Pure apart from node:crypto.
 *
 * - Password reset: bound to a fingerprint of the current password hash, so the
 *   token stops working the moment the password changes. That makes it single-use
 *   without storing anything, and an older reset link dies when a newer one is used.
 * - Refund confirmation: names one purchase and amount; the server re-checks the
 *   refund policy with fresh records when it is used, and Stripe's idempotency key
 *   makes a second use a no-op.
 * - Rating link: names one conversation and the reply being rated. Anyone holding the
 *   email can rate it, which is what a rating link is for; it changes no account.
 * - Status subscriptions: a confirm link (7 days) proves the address belongs to the person
 *   subscribing; an unsubscribe link (no practical expiry) sits in every incident email.
 * - Webhook signatures for inbound email follow the Svix scheme used by Resend.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

type Purpose = "password_reset" | "refund_confirm" | "rating" | "status_confirm" | "status_unsubscribe" | "record_unsubscribe";

export function supportTokenSecret(env: Record<string, string | undefined> = process.env): string | null {
  const s = env.SUPPORT_TOKEN_SECRET?.trim() || env.NEXTAUTH_SECRET?.trim() || env.AUTH_SECRET?.trim();
  return s && s.length >= 16 ? s : null;
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url").toString("utf8");
const mac = (secret: string, purpose: Purpose, body: string) => createHmac("sha256", secret).update(`v19-support:${purpose}:${body}`).digest("base64url");

function sign(secret: string, purpose: Purpose, payload: Record<string, unknown>): string {
  const body = b64(JSON.stringify(payload));
  return `${body}.${mac(secret, purpose, body)}`;
}

function open(secret: string, purpose: Purpose, token: unknown, now: Date): Record<string, unknown> | null {
  if (typeof token !== "string" || token.length > 2_000) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const expected = Buffer.from(mac(secret, purpose, body));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  let payload: unknown;
  try { payload = JSON.parse(unb64(body)); } catch { return null; }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const p = payload as Record<string, unknown>;
  if (typeof p.exp !== "number" || p.exp <= now.getTime()) return null;
  return p;
}

export const passwordFingerprint = (passwordHash: string) => createHash("sha256").update(`v19-pw:${passwordHash}`).digest("base64url").slice(0, 22);

export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

export function issuePasswordResetToken(secret: string, user: { id: string; passwordHash: string }, now = new Date()): string {
  return sign(secret, "password_reset", { u: user.id, f: passwordFingerprint(user.passwordHash), exp: now.getTime() + PASSWORD_RESET_TTL_MS });
}

/** Returns the user id when the token is authentic, unexpired and the password has not changed since. */
export function verifyPasswordResetToken(secret: string, token: unknown, lookup: (userId: string) => { passwordHash: string | null } | null, now = new Date()): string | null {
  const p = open(secret, "password_reset", token, now);
  if (!p || typeof p.u !== "string" || typeof p.f !== "string") return null;
  const user = lookup(p.u);
  if (!user?.passwordHash) return null;
  const a = Buffer.from(passwordFingerprint(user.passwordHash));
  const b = Buffer.from(p.f);
  return a.length === b.length && timingSafeEqual(a, b) ? p.u : null;
}

/** Peeks the user id from a reset token without trusting it (for the lookup step only). */
export function resetTokenUserId(token: unknown): string | null {
  if (typeof token !== "string") return null;
  try { const p = JSON.parse(unb64(token.split(".")[0] ?? "")); return typeof p?.u === "string" && p.u.length <= 64 ? p.u : null; } catch { return null; }
}

export const REFUND_CONFIRM_TTL_MS = 24 * 60 * 60 * 1000;

export interface RefundConfirmClaims { leadId: string; purchaseId: string; organizationId: string; userId: string; amountCents: number }

export function issueRefundConfirmToken(secret: string, c: RefundConfirmClaims, now = new Date()): string {
  return sign(secret, "refund_confirm", { l: c.leadId, p: c.purchaseId, o: c.organizationId, u: c.userId, a: c.amountCents, exp: now.getTime() + REFUND_CONFIRM_TTL_MS });
}

export function verifyRefundConfirmToken(secret: string, token: unknown, now = new Date()): RefundConfirmClaims | null {
  const p = open(secret, "refund_confirm", token, now);
  if (!p) return null;
  const { l, p: purchaseId, o, u, a } = p;
  if (typeof l !== "string" || typeof purchaseId !== "string" || typeof o !== "string" || typeof u !== "string" || typeof a !== "number" || !Number.isSafeInteger(a) || a <= 0) return null;
  return { leadId: l, purchaseId, organizationId: o, userId: u, amountCents: a };
}

export const RATING_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface RatingClaims { leadId: string; reply: number }

/** Signed link for "Did this solve it?" on one reply (`reply` = its 1-based position among V19 Support's replies). */
export function issueRatingToken(secret: string, c: RatingClaims, now = new Date()): string {
  return sign(secret, "rating", { l: c.leadId, r: c.reply, exp: now.getTime() + RATING_TTL_MS });
}

export function verifyRatingToken(secret: string, token: unknown, now = new Date()): RatingClaims | null {
  const p = open(secret, "rating", token, now);
  if (!p) return null;
  if (typeof p.l !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(p.l) || typeof p.r !== "number" || !Number.isSafeInteger(p.r) || p.r < 1 || p.r > 1_000) return null;
  return { leadId: p.l, reply: p.r };
}

export const STATUS_CONFIRM_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const STATUS_UNSUBSCRIBE_TTL_MS = 10 * 365 * 24 * 60 * 60 * 1000;

export function issueStatusToken(secret: string, kind: "confirm" | "unsubscribe", email: string, now = new Date()): string {
  return sign(secret, kind === "confirm" ? "status_confirm" : "status_unsubscribe", { e: email, exp: now.getTime() + (kind === "confirm" ? STATUS_CONFIRM_TTL_MS : STATUS_UNSUBSCRIBE_TTL_MS) });
}

/** The subscriber's email when the token is authentic and unexpired. */
export function verifyStatusToken(secret: string, kind: "confirm" | "unsubscribe", token: unknown, now = new Date()): string | null {
  const p = open(secret, kind === "confirm" ? "status_confirm" : "status_unsubscribe", token, now);
  return p && typeof p.e === "string" && p.e.length <= 254 ? p.e : null;
}

/** Link in the Monday change record that stops (or restarts) it for one user. */
export function issueRecordUnsubscribeToken(secret: string, userId: string, now = new Date()): string {
  return sign(secret, "record_unsubscribe", { u: userId, exp: now.getTime() + STATUS_UNSUBSCRIBE_TTL_MS });
}

export function verifyRecordUnsubscribeToken(secret: string, token: unknown, now = new Date()): string | null {
  const p = open(secret, "record_unsubscribe", token, now);
  return p && typeof p.u === "string" && p.u.length > 0 && p.u.length <= 64 ? p.u : null;
}

/**
 * Svix webhook verification (Resend inbound email). `secret` is "whsec_<base64>".
 * Signed content is `${id}.${timestamp}.${rawBody}`; the header holds one or more
 * space-separated "v1,<base64>" signatures. Timestamps older or newer than 5
 * minutes are refused to stop replays.
 */
export function verifySvixSignature(input: { secret: string; id: string | null; timestamp: string | null; signature: string | null; body: string; now?: Date }): boolean {
  const { secret, id, timestamp, signature, body } = input;
  if (!secret || !id || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  const nowSec = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > 300) return false;
  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
  if (key.length === 0) return false;
  const expected = Buffer.from(createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64"));
  return signature.split(" ").some((part) => {
    const [version, sig] = part.split(",");
    if (version !== "v1" || !sig) return false;
    const got = Buffer.from(sig);
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}
