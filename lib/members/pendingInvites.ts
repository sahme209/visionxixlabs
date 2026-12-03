/**
 * Pending invitations. Pure.
 *
 * Invite links are signed tokens and create no membership row until someone accepts, so the
 * list comes from the audit record of each invite ("members.invite") within the link lifetime,
 * minus emails that are already members. The newest invite per email wins.
 */
export const INVITE_LIFETIME_DAYS = 7;
/** Carries a just-created invite link from the invite form to Members, once, outside the URL. */
export const INVITE_FLASH_COOKIE = "v19_invite_link";
/** Carries the email (and role) of an invite that was refused because one is already pending. */
export const INVITE_PENDING_COOKIE = "v19_invite_pending";

export interface InviteAuditRow { occurredAt: Date; detail: unknown }
export interface PendingInvite { email: string; role: string; sentAt: Date; expiresAt: Date }

/** voidedAt: when a member with that email was removed; invites sent before then no longer work. */
export function pendingInvites(rows: readonly InviteAuditRow[], memberEmails: readonly string[], now: Date, voidedAt: ReadonlyMap<string, Date> = new Map()): PendingInvite[] {
  const members = new Set(memberEmails.map((e) => e.trim().toLowerCase()));
  const byEmail = new Map<string, PendingInvite>();
  for (const row of rows) {
    const d = row.detail && typeof row.detail === "object" ? (row.detail as Record<string, unknown>) : {};
    if (typeof d.email !== "string" || typeof d.role !== "string") continue;
    const email = d.email.trim().toLowerCase();
    if (!email || members.has(email)) continue;
    const expiresAt = new Date(row.occurredAt.getTime() + INVITE_LIFETIME_DAYS * 86_400_000);
    if (expiresAt <= now) continue;
    const voided = voidedAt.get(email);
    if (voided && row.occurredAt <= voided) continue;
    const current = byEmail.get(email);
    if (!current || current.sentAt < row.occurredAt) byEmail.set(email, { email, role: d.role, sentAt: row.occurredAt, expiresAt });
  }
  return [...byEmail.values()].sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime());
}

export const pendingAdminInvites = (invites: readonly PendingInvite[]) =>
  invites.filter((i) => i.role === "owner" || i.role === "admin").length;
