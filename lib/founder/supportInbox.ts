/**
 * Support inbox (pure): the conversations V19 Support passed to the founder, as cards to act on,
 * oldest wait first. Each card says who, why it came to you, how long they have waited, what they
 * said last, and carries a reply that opens in the founder's own email with that message quoted.
 */
import type { Conversation } from "./supportOverview";
import { waitedFor } from "./waitingOnYou";

const DAY = 86_400_000;
const QUOTE_MAX = 600;
const EXCERPT_MAX = 280;

export interface InboxItem {
  id: string;
  who: string;
  email: string;
  topic: string;
  /** Why V19 Support passed it to a person, in its own words. */
  reason: string | null;
  waited: string;
  /** Waiting over a day: the most urgent thing on the page. */
  urgent: boolean;
  lastCustomerText: string | null;
  replyHref: string;
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** mailto: with a subject and the customer's last message quoted, so the reply starts in context. */
export function replyMailto(c: Conversation): string {
  const last = c.messages.filter((m) => m.from === "customer").at(-1);
  const first = c.name?.trim().split(/\s+/)[0];
  const lines = [first ? `Hi ${first},` : "Hi,", "", "", ""];
  if (last) {
    const day = new Date(last.at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    lines.push(`On ${day} you wrote:`, ...clip(last.text.trim(), QUOTE_MAX).split("\n").map((l) => `> ${l}`));
  }
  const subject = `Re: ${c.topic ?? "your message to V19"}`;
  return `mailto:${encodeURIComponent(c.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join("\n"))}`;
}

export function inboxItem(c: Conversation, now: Date): InboxItem {
  const last = c.messages.filter((m) => m.from === "customer").at(-1);
  return {
    id: c.id, who: c.name ?? c.email, email: c.email, topic: c.topic ?? "Not classified", reason: c.escalation,
    waited: waitedFor(c.lastAt, now), urgent: now.getTime() - Date.parse(c.lastAt) > DAY,
    lastCustomerText: last ? clip(last.text.trim().replace(/\s+/g, " "), EXCERPT_MAX) : null,
    replyHref: replyMailto(c),
  };
}

/** Only conversations still waiting on the founder, oldest wait first. */
export function supportInbox(conversations: readonly Conversation[], now: Date): InboxItem[] {
  return conversations.filter((c) => c.waitingOnYou).sort((a, b) => a.lastAt.localeCompare(b.lastAt)).map((c) => inboxItem(c, now));
}
