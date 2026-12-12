/**
 * What is in a change, commit by commit: the commits between the live commit and the commit under review, who
 * wrote them and the ticket keys their messages name. Pure; the readers pass the commits in the order the
 * server gives them (oldest first). Ticket keys come from the messages as written: V19 does not open the tickets.
 */

export interface ReachCommit { sha: string; title: string; author: string | null; at: string | null }
export interface ReachCommits {
  /** How many commits the server says are in the change (can be more than were listed). */
  total: number;
  /** Newest first, at most COMMITS_SHOWN. */
  shown: ReachCommit[];
  /** Ticket keys named in the listed commit messages ("PAY-12", "V19-4", "#88"), in first-seen order. */
  tickets: string[];
  /** Distinct authors of the listed commits. */
  authors: string[];
}

export const COMMITS_SHOWN = 10;
const MAX_TICKETS = 20;
/** Upper-case words with a number that are standards or units, not tickets. */
const NOT_TICKETS = new Set(["UTF", "SHA", "ISO", "AES", "RFC", "CVE", "GPT", "TLS", "SSL", "HTTP", "X", "MD", "RSA", "ECDSA", "PEP", "COVID", "ES", "WCAG", "IPV"]);

export function ticketKeys(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(?<![\w-])([A-Z][A-Z0-9]{1,9})-(\d{1,7})(?![\w-])/g)) {
    if (NOT_TICKETS.has(m[1])) continue;
    out.push(`${m[1]}-${m[2]}`);
  }
  for (const m of text.matchAll(/(?<![\w&/])#(\d{1,7})\b/g)) out.push(`#${m[1]}`);
  return out;
}

export function summarizeCommits(list: ReadonlyArray<{ sha: string; message: string; author: string | null; at: string | null }>, total: number): ReachCommits {
  const tickets: string[] = []; const authors: string[] = [];
  for (const c of list) {
    for (const t of ticketKeys(c.message)) if (!tickets.includes(t) && tickets.length < MAX_TICKETS) tickets.push(t);
    if (c.author && !authors.includes(c.author)) authors.push(c.author);
  }
  const shown = [...list].reverse().slice(0, COMMITS_SHOWN).map((c) => ({ sha: c.sha, title: (c.message.split("\n")[0] ?? "").slice(0, 160), author: c.author, at: c.at }));
  return { total: Math.max(total, list.length), shown, tickets, authors };
}

/** "4 commits by Dana and Lee, naming PAY-12 and V19-4." */
export function commitsSentence(c: ReachCommits): string {
  const n = `${c.total} ${c.total === 1 ? "commit" : "commits"}`;
  const by = c.authors.length ? ` by ${list(c.authors.slice(0, 3))}${c.authors.length > 3 ? ` and ${c.authors.length - 3} more` : ""}` : "";
  const naming = c.tickets.length ? `, naming ${list(c.tickets.slice(0, 4))}${c.tickets.length > 4 ? ` and ${c.tickets.length - 4} more` : ""}` : ", naming no ticket";
  return `${n}${by}${naming}.`;
}

function list(items: readonly string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
