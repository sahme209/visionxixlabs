import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rateLimit";

/**
 * Attempt limiter shared by every server instance. The in-memory limiter in lib/rateLimit.ts only
 * counts requests that land on one serverless instance, so on Vercel an attacker spread across
 * instances could make far more password guesses than intended. This keeps the count in Postgres.
 *
 * The in-memory check still runs first, as a cheap guard. If the database is unreachable or the
 * table is missing, the decision falls back to that in-memory check rather than locking every
 * user out of sign-in.
 */
export interface DurableLimit {
  /** Distinguishes limits that share a subject, for example "login" or "signup". */
  scope: string;
  /** Attempts allowed per window. */
  max: number;
  windowSeconds: number;
}

export type DurableRateLimitDb = { $queryRaw(query: TemplateStringsArray, ...values: unknown[]): Promise<unknown> };

export function durableRateLimitKey(scope: string, subject: string): string {
  return createHash("sha256").update(`${scope}\u0000${subject.trim().toLowerCase()}`).digest("hex");
}

/** Counts one attempt and returns whether it is allowed. */
export async function allowAttempt(limit: DurableLimit, subject: string, db: DurableRateLimitDb = prisma as unknown as DurableRateLimitDb): Promise<boolean> {
  if (!checkRateLimit(`${limit.scope}:${subject.trim().toLowerCase()}`)) return false;
  const key = durableRateLimitKey(limit.scope, subject);
  // Both times come from this server's clock: CURRENT_TIMESTAMP on a timestamp-without-time-zone
  // column uses the database session's time zone, which made windows hours long off UTC.
  const now = new Date();
  const windowStart = new Date(now.getTime() - limit.windowSeconds * 1000);
  try {
    const rows = (await db.$queryRaw`
      INSERT INTO "AuthRateLimitBucket" ("key", "windowStart", "count")
      VALUES (${key}, ${now}, 1)
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "AuthRateLimitBucket"."windowStart" < ${windowStart} THEN 1 ELSE "AuthRateLimitBucket"."count" + 1 END,
        "windowStart" = CASE WHEN "AuthRateLimitBucket"."windowStart" < ${windowStart} THEN ${now} ELSE "AuthRateLimitBucket"."windowStart" END
      RETURNING "count"`) as Array<{ count: number | bigint }>;
    const count = Number(rows[0]?.count ?? 0);
    return count >= 1 && count <= limit.max;
  } catch {
    // Database unavailable: the in-memory check above already decided.
    return true;
  }
}

/** Password sign-in: 10 tries per email per 15 minutes, across all instances. */
export const LOGIN_LIMIT: DurableLimit = { scope: "login", max: 10, windowSeconds: 15 * 60 };
/** Account creation: 5 per source IP per hour. */
export const SIGNUP_LIMIT: DurableLimit = { scope: "signup", max: 5, windowSeconds: 60 * 60 };
/** Verification email: 5 per mailbox per hour. */
export const VERIFICATION_EMAIL_LIMIT: DurableLimit = { scope: "verification-email", max: 5, windowSeconds: 60 * 60 };
/** Anonymous in-product feedback: 20 per source IP per hour. */
export const FEEDBACK_LIMIT: DurableLimit = { scope: "feedback", max: 20, windowSeconds: 60 * 60 };
/** Desktop pairing requests: 20 per source IP per 10 minutes. */
export const PAIRING_START_LIMIT: DurableLimit = { scope: "pairing-start", max: 20, windowSeconds: 10 * 60 };
