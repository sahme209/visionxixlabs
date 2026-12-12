/**
 * Signed confirm and unsubscribe tokens for Watch status page subscribers.
 * Server-only: kept apart from watchPageIncidents.ts so client components can import its labels.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { normalizeEmail } from "./watchPageIncidents";

type TokenKind = "confirm" | "unsubscribe";
const TTL: Record<TokenKind, number> = { confirm: 7 * 86_400_000, unsubscribe: 10 * 365 * 86_400_000 };
const mac = (secret: string, kind: TokenKind, body: string) => createHmac("sha256", secret).update(`v19-watch-page:${kind}:${body}`).digest("base64url");

export function issuePageToken(secret: string, kind: TokenKind, pageId: string, email: string, now = new Date()): string {
  const body = Buffer.from(JSON.stringify({ p: pageId, e: email, exp: now.getTime() + TTL[kind] }), "utf8").toString("base64url");
  return `${body}.${mac(secret, kind, body)}`;
}

/** The page and address when the token is authentic, unexpired and of this kind. */
export function verifyPageToken(secret: string, kind: TokenKind, token: unknown, now = new Date()): { pageId: string; email: string } | null {
  if (typeof token !== "string" || token.length > 1_000) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const expected = Buffer.from(mac(secret, kind, body));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  let p: unknown;
  try { p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
  if (!p || typeof p !== "object") return null;
  const o = p as Record<string, unknown>;
  if (typeof o.exp !== "number" || o.exp <= now.getTime() || typeof o.p !== "string" || o.p.length > 64 || typeof o.e !== "string" || !normalizeEmail(o.e)) return null;
  return { pageId: o.p, email: o.e };
}
