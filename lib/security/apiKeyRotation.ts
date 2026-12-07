/**
 * API key rotation and expiry hygiene. Pure: no I/O.
 *
 * Self-service keys always expire (at most 90 days), so a CI pipeline breaks the day its key runs out
 * unless someone replaces it in time. Rotation mints a replacement with the same name, permissions,
 * environment and IP ranges for the same lifetime, and lets the old key keep working for a chosen
 * overlap (none, a day or a week) so the secret can be swapped without downtime. Fourteen days before a
 * key expires, owners and admins are told once.
 */
import { DEFAULT_EXPIRY_DAYS, MAX_EXPIRY_DAYS } from "./selfServiceApiKeyPolicy";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** How long the old key keeps working after a rotation: right away, one day, or one week. */
export const ROTATION_OVERLAP_HOURS = [0, 24, 168] as const;
export type RotationOverlapHours = (typeof ROTATION_OVERLAP_HOURS)[number];
/** Owners and admins hear about a key this many days before it stops working. */
export const EXPIRY_NOTICE_DAYS = 14;
/** A key nobody has used for this long is probably no longer needed. */
export const UNUSED_AFTER_DAYS = 30;

export function parseRotationOverlap(value: unknown): RotationOverlapHours | null {
  return typeof value === "number" && (ROTATION_OVERLAP_HOURS as readonly number[]).includes(value) ? value as RotationOverlapHours : null;
}

export interface RotatableKey {
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
  /** Set once the key has been replaced; a key is rotated at most once. */
  rotatedAt: Date | null;
}

export type RotationPlan =
  | { ok: true; lifetimeDays: number; newExpiresAt: Date; oldExpiresAt: Date; revokeOldNow: boolean }
  | { ok: false; error: "overlap_invalid" | "key_revoked" | "key_expired" | "key_already_rotated" };

/** What a rotation does, or why it can't happen. The replacement lasts as long as the original was given. */
export function planRotation(key: RotatableKey, overlapHours: unknown, now: Date): RotationPlan {
  const overlap = parseRotationOverlap(overlapHours);
  if (overlap === null) return { ok: false, error: "overlap_invalid" };
  if (key.revokedAt) return { ok: false, error: "key_revoked" };
  if (key.rotatedAt) return { ok: false, error: "key_already_rotated" };
  if (key.expiresAt && key.expiresAt.getTime() <= now.getTime()) return { ok: false, error: "key_expired" };
  const given = key.expiresAt ? Math.round((key.expiresAt.getTime() - key.createdAt.getTime()) / DAY) : DEFAULT_EXPIRY_DAYS;
  const lifetimeDays = Math.min(MAX_EXPIRY_DAYS, Math.max(1, given));
  const overlapEnd = now.getTime() + overlap * HOUR;
  const oldEnd = key.expiresAt ? Math.min(key.expiresAt.getTime(), overlapEnd) : overlapEnd;
  return { ok: true, lifetimeDays, newExpiresAt: new Date(now.getTime() + lifetimeDays * DAY), oldExpiresAt: new Date(oldEnd), revokeOldNow: overlap === 0 };
}

export interface HygieneKey extends RotatableKey {
  lastUsedAt: Date | null;
}

export type KeyHealth =
  | { state: "revoked" | "expired" }
  | { state: "replaced"; endsAt: Date }
  | { state: "expiring_soon"; daysLeft: number }
  | { state: "unused"; days: number | null }
  | { state: "ok" };

/** One line of advice per key: replace it soon, nobody uses it, or nothing to do. */
export function keyHealth(key: HygieneKey, now: Date): KeyHealth {
  if (key.revokedAt) return { state: "revoked" };
  if (key.expiresAt && key.expiresAt.getTime() <= now.getTime()) return { state: "expired" };
  if (key.rotatedAt) return { state: "replaced", endsAt: key.expiresAt ?? now };
  if (key.expiresAt && key.expiresAt.getTime() - now.getTime() <= EXPIRY_NOTICE_DAYS * DAY) {
    return { state: "expiring_soon", daysLeft: Math.max(1, Math.ceil((key.expiresAt.getTime() - now.getTime()) / DAY)) };
  }
  const since = key.lastUsedAt ?? key.createdAt;
  const idleDays = Math.floor((now.getTime() - since.getTime()) / DAY);
  if (idleDays >= UNUSED_AFTER_DAYS) return { state: "unused", days: key.lastUsedAt ? idleDays : null };
  return { state: "ok" };
}

/** Whether owners and admins still need to hear that this key is about to expire. */
export function dueForExpiryNotice(key: RotatableKey & { expiryNoticeAt: Date | null }, now: Date): boolean {
  if (key.revokedAt || key.rotatedAt || key.expiryNoticeAt || !key.expiresAt) return false;
  const left = key.expiresAt.getTime() - now.getTime();
  return left > 0 && left <= EXPIRY_NOTICE_DAYS * DAY;
}

export interface ExpiringKeyLine { name: string; prefix: string; expiresAt: Date; lastUsedAt: Date | null }

/** The one email owners and admins get when keys are about to expire. Plain text, no secrets. */
export function expiryNoticeEmail(input: { workspaceName: string; keys: readonly ExpiringKeyLine[]; link: string; now: Date }): { subject: string; text: string } {
  const n = input.keys.length;
  const subject = n === 1
    ? `API key "${input.keys[0]!.name}" expires soon in ${input.workspaceName}`
    : `${n} API keys expire soon in ${input.workspaceName}`;
  const lines = input.keys.map((k) => {
    const days = Math.max(1, Math.ceil((k.expiresAt.getTime() - input.now.getTime()) / DAY));
    const used = k.lastUsedAt ? `last used ${k.lastUsedAt.toISOString().slice(0, 10)}` : "never used";
    return `- ${k.name} (${k.prefix}…): expires ${k.expiresAt.toISOString().slice(0, 10)}, in ${days} day${days === 1 ? "" : "s"}; ${used}`;
  });
  const text = [
    `${n === 1 ? "This API key stops" : "These API keys stop"} working soon in ${input.workspaceName}:`,
    "",
    ...lines,
    "",
    "Anything still using an expired key (a CI pipeline, a script or an AI agent) is refused. To keep it working, open API keys and choose Rotate: V19 makes a replacement with the same name, permissions and IP ranges, and the old key keeps working for the overlap you pick, so you can swap the secret without downtime. If nothing uses a key any more, let it expire or revoke it.",
    "",
    input.link,
    "",
    "You get this once per key because you are an owner or admin of this workspace.",
  ].join("\n");
  return { subject, text };
}
