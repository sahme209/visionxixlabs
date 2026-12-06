/**
 * "Paid services" on Usage & billing: every one-time paid add-on the workspace has running or that
 * just ended, in one list, with the date it is paid until, what happens when that date passes, and
 * where to renew or stop it. Pure and safe in the browser.
 *
 * Nothing here renews on its own, so the list is the whole answer to "what am I paying for and
 * what happens next?". It shows nothing when the workspace never bought a paid add-on.
 */

export interface RoomFact { auditorLabel: string; framework: string; state: string; expiresAt: string | null }
export interface ServerFact { name: string; sizeLabel: string; priceCents: number; phase: string; paidUntil: string | null; stopsAt: string | null; deletedAfter: string | null }
export interface ArchiveFact { state: "not_started" | "active" | "lapsed"; activeUntil: string | null; windows: number }

export type PaidServiceTone = "active" | "ending" | "ended";

export interface PaidServiceRow {
  key: string;
  name: string;
  /** What it is, in a few words. */
  what: string;
  /** "Paid until 2027-01-05" or "Ended 2026-12-01". */
  status: string;
  /** What happens at the end date, so nothing is a surprise. */
  next: string;
  tone: PaidServiceTone;
  manageHref: string;
  manageLabel: string;
}

const DAY = 86_400_000;
const day = (iso: string) => iso.slice(0, 10);
const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
/** Ending soon: within this many days a row is marked, matching the reminder emails. */
export const ENDING_SOON_DAYS = 14;
/** Ended rows stay on the list this long so the customer sees what stopped. */
export const SHOW_ENDED_DAYS = 30;

function tone(until: string | null, now: Date, active: boolean): PaidServiceTone {
  if (!active) return "ended";
  if (until && new Date(until).getTime() - now.getTime() <= ENDING_SOON_DAYS * DAY) return "ending";
  return "active";
}

const recentlyEnded = (at: string | null, now: Date) => Boolean(at) && now.getTime() - new Date(at!).getTime() <= SHOW_ENDED_DAYS * DAY;

export function paidServicesSummary(input: { rooms: readonly RoomFact[]; servers: readonly ServerFact[]; archive: ArchiveFact | null }, now: Date): PaidServiceRow[] {
  const rows: PaidServiceRow[] = [];

  if (input.archive && input.archive.state !== "not_started" && input.archive.activeUntil) {
    const a = input.archive;
    const active = a.state === "active";
    if (active || recentlyEnded(a.activeUntil, now)) {
      rows.push({
        key: "sealed_archive", name: "Sealed 7-year archive", what: `${a.windows} audit ${a.windows === 1 ? "window" : "windows"} archived`,
        status: active ? `Paid until ${day(a.activeUntil!)}` : `Ended ${day(a.activeUntil!)}`,
        next: active ? "After that, new windows aren't archived until you renew. Archived windows stay locked for their seven years." : "Archived windows stay locked for their seven years. Renew to archive new ones.",
        tone: tone(a.activeUntil, now, active), manageHref: "/control/audit-security#sealed-archive", manageLabel: active ? "Manage" : "Renew",
      });
    }
  }

  for (const s of input.servers) {
    if (s.phase === "awaiting_payment") continue;
    const active = s.phase === "running" || s.phase === "grace" || s.phase === "cancelled";
    const lastDate = s.phase === "stopped" ? s.deletedAfter : s.stopsAt;
    if (!active && s.phase !== "stopped" && !recentlyEnded(s.paidUntil, now)) continue;
    const next =
      s.phase === "running" ? `Keeps running until ${s.stopsAt ? day(s.stopsAt) : "the grace days end"} if not renewed, then stops. Its disk is kept until ${s.deletedAfter ? day(s.deletedAfter) : "the hold ends"}.`
      : s.phase === "grace" ? `Paid time ended. Stops ${s.stopsAt ? day(s.stopsAt) : "soon"} unless renewed (${usd(s.priceCents)} for 30 days).`
      : s.phase === "cancelled" ? `Cancelled: stops ${s.stopsAt ? day(s.stopsAt) : "at the end of the paid time"}, with no further charge.`
      : s.phase === "stopped" ? `Stopped. Renew before ${lastDate ? day(lastDate) : "the hold ends"} to keep its disk; after that it is deleted.`
      : "Deleted.";
    rows.push({
      key: `server:${s.name}`, name: `V19-run server · ${s.name}`, what: `${s.sizeLabel}, ${usd(s.priceCents)} per 30 days`,
      status: s.paidUntil ? (active ? `Paid until ${day(s.paidUntil)}` : `Ended ${day(s.paidUntil)}`) : "Not paid",
      next, tone: s.phase === "stopped" || s.phase === "grace" ? "ending" : tone(s.paidUntil, now, active),
      manageHref: "/control/hosting#v19-servers", manageLabel: s.phase === "cancelled" ? "View" : "Renew or cancel",
    });
  }

  for (const r of input.rooms) {
    const open = r.state === "open";
    if (!open && !(r.state === "expired" && recentlyEnded(r.expiresAt, now))) continue;
    rows.push({
      key: `room:${r.auditorLabel}:${r.framework}:${r.expiresAt}`, name: `Auditor room · ${r.auditorLabel}`, what: `${r.framework.toUpperCase()} audit period`,
      status: r.expiresAt ? (open ? `Open until ${day(r.expiresAt)}` : `Ended ${day(r.expiresAt)}`) : "Open",
      next: open ? "The link stops working on that date. Nothing renews; close it earlier any time." : "The link no longer works. Open a new room for the next audit.",
      tone: tone(r.expiresAt, now, open), manageHref: "/control/audit-security#auditor-room", manageLabel: open ? "Manage" : "View",
    });
  }

  const order: Record<PaidServiceTone, number> = { ending: 0, active: 1, ended: 2 };
  return rows.sort((a, b) => order[a.tone] - order[b.tone]);
}
