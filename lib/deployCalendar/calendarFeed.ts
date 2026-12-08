/**
 * The deploy calendar as an iCalendar (RFC 5545) feed: one person subscribes once in Google Calendar,
 * Outlook or Apple Calendar and sees their team's booked deploy slots and every freeze next to their own
 * meetings. Pure; the route loads the rows. Cancelled slots stay listed as cancelled so a subscribed
 * calendar removes them on its next refresh. With "busy" detail, titles, repositories and names are left out.
 */
import { foldLine, icsText } from "../status/maintenanceCalendar";
import type { CalendarEnvironment, CalendarSlot, FeedDetail, FreezeSpan } from "./calendarKernel";

export const FEED_PATH = "/api/calendar/feed";
/** How far back and ahead the feed reaches. */
export const FEED_DAYS_BACK = 30;
export const FEED_DAYS_AHEAD = 90;
export const FEED_FREEZE_DAYS_AHEAD = 45;

const stamp = (d: Date | string) => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

export interface CalendarFeedInput {
  siteUrl: string; workspaceName: string; detail: FeedDetail;
  environments: readonly CalendarEnvironment[]; slots: readonly CalendarSlot[]; freezes: readonly FreezeSpan[];
  now: Date;
}

export function buildCalendarFeed(input: CalendarFeedInput): string {
  const origin = input.siteUrl.replace(/\/$/, "");
  const host = new URL(origin).hostname;
  const envName = new Map(input.environments.map((e) => [e.id, e.name]));
  const busy = input.detail === "busy";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Vision XIX Labs//V19 deploy calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsText(`V19 deploys · ${input.workspaceName}`)}`,
    `X-WR-CALDESC:${icsText("Booked deploy slots and freezes from your V19 workspace. Book and cancel slots in the V19 desktop app, Deployments → Calendar.")}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT15M",
    "X-PUBLISHED-TTL:PT15M",
  ];
  for (const s of input.slots) {
    const env = envName.get(s.environmentId);
    if (!env) continue;
    const description = busy
      ? `A deploy slot is booked on ${env}. Details are hidden by this workspace's settings.`
      : [
        `Booked by ${s.bookedBy}.`,
        s.repositoryFullName ? `Repository: ${s.repositoryFullName}${s.ref ? ` (${s.ref})` : ""}.` : "",
        s.note ?? "",
        s.status === "cancelled" ? `Cancelled${s.cancelledBy ? ` by ${s.cancelledBy}` : ""}.` : "A slot is a plan: the release gate still decides when the deploy goes out.",
      ].filter(Boolean).join("\n\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:slot-${s.id}@${host}`,
      `DTSTAMP:${stamp(s.cancelledAt ?? s.createdAt)}`,
      `DTSTART:${stamp(s.startsAt)}`,
      `DTEND:${stamp(s.endsAt)}`,
      `SUMMARY:${icsText(busy ? `Deploy booked · ${env}` : `Deploy: ${s.title} → ${env}`)}`,
      `DESCRIPTION:${icsText(description)}`,
      "CATEGORIES:Deploy",
      `STATUS:${s.status === "cancelled" ? "CANCELLED" : "CONFIRMED"}`,
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  for (const f of input.freezes) {
    const env = envName.get(f.environmentId);
    if (!env) continue;
    lines.push(
      "BEGIN:VEVENT",
      `UID:freeze-${f.environmentId}-${stamp(f.from)}@${host}`,
      `DTSTAMP:${stamp(input.now)}`,
      `DTSTART:${stamp(f.from)}`,
      `DTEND:${stamp(f.to)}`,
      `SUMMARY:${icsText(`Freeze · ${env}${busy ? "" : `: ${f.reason}`}`)}`,
      `DESCRIPTION:${icsText(`The release gate refuses deploys to ${env} during this freeze.`)}`,
      "CATEGORIES:Freeze",
      "STATUS:CONFIRMED",
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
