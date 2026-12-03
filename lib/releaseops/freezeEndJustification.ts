/**
 * The one rule for ending a deployment freeze early, shared by the cockpit, the desktop app and both
 * server routes: the person must give a fresh justification of at least 10 characters, and it can't
 * simply repeat the reason the freeze was started with. Pure; no I/O.
 */
export const FREEZE_END_WHY_MIN_LENGTH = 10;
export const FREEZE_END_WHY_MAX_LENGTH = 500;

export type FreezeEndJustification =
  | { ok: true; why: string }
  | { ok: false; error: "freeze_end_reason_too_short" | "freeze_end_reason_too_long" | "freeze_end_reason_repeats_freeze"; message: string };

const normalize = (text: string) => text.trim().replace(/\s+/g, " ").toLocaleLowerCase();

export function checkFreezeEndJustification(why: string, freezeReason: string): FreezeEndJustification {
  const trimmed = why.trim();
  if (trimmed.length < FREEZE_END_WHY_MIN_LENGTH) return { ok: false, error: "freeze_end_reason_too_short", message: `Say why you're ending this freeze early (at least ${FREEZE_END_WHY_MIN_LENGTH} characters).` };
  if (trimmed.length > FREEZE_END_WHY_MAX_LENGTH) return { ok: false, error: "freeze_end_reason_too_long", message: `Keep the reason to ${FREEZE_END_WHY_MAX_LENGTH} characters or fewer.` };
  if (normalize(trimmed) === normalize(freezeReason)) return { ok: false, error: "freeze_end_reason_repeats_freeze", message: "Give a new reason for ending the freeze, not the reason it was started with." };
  return { ok: true, why: trimmed };
}
