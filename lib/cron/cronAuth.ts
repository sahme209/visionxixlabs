/**
 * One check for every scheduled job (Vercel cron and manual operator calls).
 *
 * - Fails closed: with no CRON_SECRET set nothing is authorized.
 * - Constant time: both sides are hashed to equal-length digests and compared
 *   with timingSafeEqual, so response timing never leaks how much of the
 *   secret a guess got right.
 * - Header only: the secret is never accepted from the query string, where
 *   it would end up in access logs and browser history.
 */
import { createHash, timingSafeEqual } from "node:crypto";

/** The configured cron secret, trimmed; undefined when unset or blank. */
export function cronSecretFromEnv(): string | undefined {
  return process.env.CRON_SECRET?.trim() || undefined;
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** True only when `authorizationHeader` is exactly `Bearer <secret>` and the secret is non-empty. */
export function cronBearerMatches(authorizationHeader: string | null | undefined, secret: string | null | undefined): boolean {
  const trimmed = secret?.trim();
  if (!trimmed || typeof authorizationHeader !== "string" || authorizationHeader.length === 0) return false;
  return timingSafeEqual(digest(authorizationHeader), digest(`Bearer ${trimmed}`));
}

/** Request-level helper: reads the Authorization header and CRON_SECRET. */
export function isCronRequestAuthorized(req: { headers: { get(name: string): string | null } }): boolean {
  return cronBearerMatches(req.headers.get("authorization"), cronSecretFromEnv());
}
