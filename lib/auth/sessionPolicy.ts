/**
 * Workspace session length (enterprise control). Pure helpers.
 *
 * A workspace owner can require people to sign in again after a set number of hours. The sign-in
 * time is stamped into the session token (authAt, Unix seconds) at sign-in. A session older than
 * the workspace's limit, or one from before sign-in times were recorded, is treated as signed out
 * for that workspace, so the person signs in again and gets a fresh session.
 */
export const SESSION_POLICY_HOURS = [8, 12, 24, 72, 168] as const;
export type SessionPolicyHours = (typeof SESSION_POLICY_HOURS)[number];
export const DEFAULT_SESSION_HOURS = 30 * 24;

export function isSessionPolicyHours(value: unknown): value is SessionPolicyHours {
  return typeof value === "number" && (SESSION_POLICY_HOURS as readonly number[]).includes(value);
}

/** True when a session signed in at authAt (Unix seconds) is too old for a limit of maxHours. */
export function sessionExpiredByPolicy(authAt: unknown, maxHours: number | null | undefined, nowMs: number): boolean {
  if (!maxHours) return false;
  if (typeof authAt !== "number" || !Number.isFinite(authAt) || authAt <= 0) return true;
  return nowMs - authAt * 1000 > maxHours * 3_600_000;
}

/** Idle limits (NIST AC-11/AC-12): sign in again after this many minutes with no activity. */
export const IDLE_POLICY_MINUTES = [15, 30, 60, 120] as const;
export type IdlePolicyMinutes = (typeof IDLE_POLICY_MINUTES)[number];

export function isIdlePolicyMinutes(value: unknown): value is IdlePolicyMinutes {
  return typeof value === "number" && (IDLE_POLICY_MINUTES as readonly number[]).includes(value);
}

/**
 * True when a session has been idle longer than idleMinutes. seenAt (Unix seconds) is the last
 * activity the browser reported; before any is reported the sign-in time counts.
 */
export function sessionIdleByPolicy(seenAt: unknown, authAt: unknown, idleMinutes: number | null | undefined, nowMs: number): boolean {
  if (!idleMinutes) return false;
  const last = typeof seenAt === "number" && Number.isFinite(seenAt) && seenAt > 0 ? seenAt : authAt;
  if (typeof last !== "number" || !Number.isFinite(last) || last <= 0) return true;
  return nowMs - last * 1000 > idleMinutes * 60_000;
}

/** Both limits for one session: past the absolute limit, or idle too long. */
export function sessionEndedByPolicy(session: { authAt?: unknown; seenAt?: unknown; passwordOnly?: unknown } | null | undefined, policy: { maxSessionHours?: number | null; idleMinutes?: number | null; requireMfa?: boolean | null } | null | undefined, nowMs: number): boolean {
  if (!policy) return false;
  // Two-step sign-in required: a password sign-in without the second step doesn't open this workspace.
  if (policy.requireMfa && session?.passwordOnly === true) return true;
  return sessionExpiredByPolicy(session?.authAt, policy.maxSessionHours, nowMs) || sessionIdleByPolicy(session?.seenAt, session?.authAt, policy.idleMinutes, nowMs);
}
