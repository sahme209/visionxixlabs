/**
 * Two people to make an admin (round 45). Pure rules, no I/O.
 *
 * Moving a member up to admin needs a second owner or admin whenever the workspace has one besides
 * the person asking. A sole owner or admin still promotes directly (and the audit marks it), because
 * nobody else could approve. The request lasts 72 hours; the person asking and the person being
 * promoted can never approve it. Approval re-checks that the member still has the role they had when
 * it was asked, so a stale request never applies.
 */

export const PROMOTION_TTL_HOURS = 72;
export const NOTE_MAX = 300;

export type PromotionStatus = "pending" | "approved" | "rejected" | "withdrawn" | "expired";

export type PromotionRequest = {
  id: string;
  membershipId: string;
  userId: string;
  fromRole: string;
  toRole: string;
  requestedBy: string;
  status: PromotionStatus;
  expiresAt: Date;
};

const POWERFUL = new Set(["owner", "admin"]);

/** True when moving `from` → `to` gives someone admin they didn't have. */
export function isAdminPromotion(from: string, to: string): boolean {
  return to === "admin" && !POWERFUL.has(from);
}

/** Does this promotion wait for a second person? `otherAdmins` = accepted owners/admins other than the asker and the target. */
export function needsSecondPerson(from: string, to: string, otherAdmins: number): boolean {
  return isAdminPromotion(from, to) && otherAdmins > 0;
}

export function expiresAtFrom(now: Date): Date {
  return new Date(now.getTime() + PROMOTION_TTL_HOURS * 3_600_000);
}

export function isExpired(r: Pick<PromotionRequest, "status" | "expiresAt">, now: Date): boolean {
  return r.status === "pending" && r.expiresAt.getTime() <= now.getTime();
}

export type DecideRefusal =
  | "not_pending" | "expired" | "own_request" | "own_promotion" | "not_owner_or_admin" | "note_too_long";

export function decideRefusal(
  r: PromotionRequest,
  decider: { userId: string; role: string | null; accepted: boolean },
  note: string,
  now: Date,
): DecideRefusal | null {
  if (r.status !== "pending") return "not_pending";
  if (isExpired(r, now)) return "expired";
  if (!decider.accepted || !decider.role || !POWERFUL.has(decider.role)) return "not_owner_or_admin";
  if (decider.userId === r.requestedBy) return "own_request";
  if (decider.userId === r.userId) return "own_promotion";
  if (note.length > NOTE_MAX) return "note_too_long";
  return null;
}

/** Withdraw: only the asker, or any owner/admin; never once decided. */
export function withdrawRefusal(r: PromotionRequest, by: { userId: string; role: string | null }): "not_pending" | "not_allowed" | null {
  if (r.status !== "pending") return "not_pending";
  if (by.userId === r.requestedBy) return null;
  return by.role && POWERFUL.has(by.role) ? null : "not_allowed";
}

/** At approval, the member must still exist, be accepted and hold the role they held when asked. */
export function stillApplies(r: PromotionRequest, current: { role: string; accepted: boolean } | null): boolean {
  return Boolean(current && current.accepted && current.role === r.fromRole);
}

export const REFUSAL_WORDS: Record<DecideRefusal | "not_allowed" | "target_changed", string> = {
  not_pending: "This request was already decided or withdrawn.",
  expired: "This request ran out after 72 hours. Ask again if it is still needed.",
  own_request: "You asked for this promotion, so someone else has to approve it.",
  own_promotion: "You can't approve your own promotion.",
  not_owner_or_admin: "Only an owner or admin can decide this.",
  note_too_long: `Keep the note under ${NOTE_MAX} characters.`,
  not_allowed: "Only the person who asked, or an owner or admin, can withdraw this.",
  target_changed: "This person's role changed since the request, so it was closed without changing anything.",
};

/** One plain sentence for a waiting request. */
export function waitingLine(r: { personLabel: string; askedByLabel: string; expiresAt: Date }, now: Date): string {
  const hours = Math.max(0, Math.round((r.expiresAt.getTime() - now.getTime()) / 3_600_000));
  return `${r.askedByLabel} asked to make ${r.personLabel} an admin. Waits for a second owner or admin, ${hours} h left.`;
}
