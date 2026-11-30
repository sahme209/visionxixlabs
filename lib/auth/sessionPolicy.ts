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
