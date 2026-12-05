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

const HOUR = 3_600_000;
const DAY = 86_400_000;

/** "sent 3 hours ago", "sent yesterday", "sent 4 days ago": how long ago an invite went out. */
export function inviteSentLabel(sentAt: Date, now: Date): string {
  const ms = Math.max(0, now.getTime() - sentAt.getTime());
  if (ms < HOUR) return "sent just now";
  if (ms < DAY) { const h = Math.floor(ms / HOUR); return `sent ${h} hour${h === 1 ? "" : "s"} ago`; }
  const d = Math.floor(ms / DAY);
  return d === 1 ? "sent yesterday" : `sent ${d} days ago`;
}

/** "expires in 6 days", "expires in 5 hours": soon is true inside the last 24 hours, so the row can say so. */
export function inviteExpiryLabel(expiresAt: Date, now: Date): { text: string; soon: boolean } {
  const ms = expiresAt.getTime() - now.getTime();
  if (ms <= 0) return { text: "expired", soon: true };
  if (ms <= HOUR) return { text: "expires within the hour", soon: true };
  if (ms <= DAY) { const h = Math.round(ms / HOUR); return { text: `expires in ${h} hours`, soon: true }; }
  const d = Math.round(ms / DAY);
  return { text: `expires in ${d} day${d === 1 ? "" : "s"}`, soon: false };
}

/** What the invite form hands Members once, in an HTTP-only cookie: the link, who it went to, and whether it was a resend. */
export interface InviteFlash { url: string; email: string | null; resent: boolean }

export function encodeInviteFlash(flash: InviteFlash): string {
  return JSON.stringify(flash);
}

/** Reads the flash cookie. A bare URL (the earlier format) still reads, with no email. */
export function parseInviteFlash(raw: string | undefined | null): InviteFlash | null {
  if (!raw) return null;
  if (!raw.startsWith("{")) return { url: raw, email: null, resent: false };
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (typeof v.url !== "string") return null;
    const email = typeof v.email === "string" && v.email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(v.email) ? v.email : null;
    return { url: v.url, email, resent: v.resent === true };
  } catch {
    return null;
  }
}
