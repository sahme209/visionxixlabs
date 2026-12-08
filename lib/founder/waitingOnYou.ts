/**
 * Waiting on you (pure): the few things only the founder can do today, as one strip at the top of the
 * console, urgent first. Each tile is a count from live records, how long the oldest has waited, and
 * one link to act. A source that could not be read says so instead of showing zero.
 */
import type { OutreachQueue } from "./outreachQueue";
import type { SupportOverview } from "./supportOverview";

export type WaitTone = "urgent" | "today" | "clear" | "unknown";
export interface WaitTile { id: "support" | "outreach"; label: string; count: number | null; detail: string; tone: WaitTone; href: string; action: string }

const HOUR = 3_600_000;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "3 h", "2 days" */
export function waitedFor(sinceIso: string, now: Date): string {
  const h = Math.max(0, (now.getTime() - Date.parse(sinceIso)) / HOUR);
  if (h < 1) return "under an hour";
  if (h < 48) return plural(Math.floor(h), "hour");
  return plural(Math.floor(h / 24), "day");
}

const TONE_RANK: Record<WaitTone, number> = { urgent: 0, today: 1, unknown: 2, clear: 3 };

export function waitingOnYou(support: SupportOverview | null, outreach: OutreachQueue | null, now: Date): WaitTile[] {
  const tiles: WaitTile[] = [];
  if (!support) tiles.push({ id: "support", label: "Customers waiting for a reply", count: null, detail: "Support records could not be read just now.", tone: "unknown", href: "/founder/support", action: "Open support" });
  else {
    const oldest = support.needsYou[0];
    const n = support.waitingOnYou;
    // A customer passed to a person for over a day is the most urgent thing on the page.
    const late = oldest && now.getTime() - Date.parse(oldest.lastAt) > 24 * HOUR;
    tiles.push({
      id: "support", label: "Customers waiting for a reply", count: n,
      detail: n === 0 ? "V19 Support has nothing waiting on you." : `Oldest waiting ${waitedFor(oldest!.lastAt, now)}.`,
      tone: n === 0 ? "clear" : late ? "urgent" : "today", href: n === 1 && oldest ? `/founder/support/${oldest.id}` : "/founder/support", action: n === 1 ? "Open the conversation" : "Reply now",
    });
  }
  if (!outreach) tiles.push({ id: "outreach", label: "Accounts to reach out to", count: null, detail: "Customer records could not be read just now.", tone: "unknown", href: "/founder/outreach", action: "Open Reach out today" });
  else {
    const n = outreach.items.length;
    tiles.push({
      id: "outreach", label: "Accounts to reach out to", count: n,
      detail: n === 0 ? "Everyone who needed a note has one this week." : outreach.urgent > 0 ? `${outreach.urgent} urgent, ${plural(outreach.drafts, "draft")} ready to send.` : `${plural(outreach.drafts, "draft")} ready to send.`,
      tone: n === 0 ? "clear" : outreach.urgent > 0 ? "urgent" : "today", href: "/founder/outreach", action: "Open the drafts",
    });
  }
  return tiles.sort((a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone]);
}
