/**
 * Share links for protected addresses, like Vercel's shareable links: someone outside the workspace (a client, a
 * reviewer) opens one preview for a set time without a V19 account or the preview password. Pure; the IO is in
 * hostingShareLinkStore.ts and the agent (0.20.0) checks the link.
 *
 * A share link is a sign-in-with-V19 token of kind "s" (hostingMemberAccess.ts), signed with the app's key for the
 * current version and bound to one app, slot and address. The address's server turns it into its usual cookie, which
 * never outlives the link. Nothing is stored: one link can't be taken back on its own, "Sign everyone out" stops every
 * link and cookie at once. Links need sign in with V19 to be on, because that is what lets the server check them.
 */
export const SHARE_HOURS = [1, 24, 168] as const;
export type ShareHours = (typeof SHARE_HOURS)[number];
/** The agent refuses a share link that claims to last longer than this (plus a minute of clock difference). */
export const SHARE_MAX_SECONDS = 7 * 86_400;

export function shareHoursOf(raw: unknown): ShareHours | null {
  return typeof raw === "number" && (SHARE_HOURS as readonly number[]).includes(raw) ? (raw as ShareHours) : null;
}

export function shareHoursLabel(h: ShareHours): string {
  return h === 1 ? "1 hour" : h === 24 ? "1 day" : "7 days";
}

/**
 * Whether an address is one sign in with V19 protects, so a share link means something there: previews, folder
 * deployments and release copies always, an environment only when the app protects non-production addresses and it
 * isn't production.
 */
export function shareableSlot(f: { kind: string; protect: "previews" | "non_production"; tier: string | null }): boolean {
  if (f.kind === "preview" || f.kind === "upload" || f.kind === "snapshot") return true;
  return f.protect === "non_production" && f.tier !== null && f.tier !== "production";
}

export type ShareRefusal = "share_hours_invalid" | "share_address_not_found" | "share_not_protected" | "member_sign_in_off" | "member_sign_in_unavailable";

export function shareDecision(f: { hours: ShareHours | null; slotFound: boolean; protectedSlot: boolean; memberSignInOn: boolean; secretSet: boolean; host: string | null }): { ok: true } | { ok: false; error: ShareRefusal } {
  if (!f.hours) return { ok: false, error: "share_hours_invalid" };
  if (!f.slotFound || !f.host) return { ok: false, error: "share_address_not_found" };
  if (!f.protectedSlot) return { ok: false, error: "share_not_protected" };
  if (!f.memberSignInOn) return { ok: false, error: "member_sign_in_off" };
  if (!f.secretSet) return { ok: false, error: "member_sign_in_unavailable" };
  return { ok: true };
}

/** How long the cookie a share link sets may live: the usual 12 hours, never past the link. */
export function shareCookieSeconds(linkExpiresAt: number, nowSeconds: number, usual = 12 * 3600): number {
  return Math.max(0, Math.min(usual, linkExpiresAt - nowSeconds));
}
