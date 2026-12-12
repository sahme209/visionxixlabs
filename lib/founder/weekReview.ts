/**
 * The founder's week in review (pure): the last 7 days against the 7 before, for the numbers that
 * move a young company. Each row says whether up is good, bad or neither, so the page can colour
 * changes honestly. Read-only.
 */

export type WeekMetric =
  | "newWorkspaces" | "activeWorkspaces" | "firstTimePayers" | "netCents" | "refundedCents"
  | "deployments" | "failedDeployments" | "aiCalls" | "supportConversations" | "passedToYou" | "incidentsOpened" | "automaticActions" | "accountsReached";
export type WeekCounts = Record<WeekMetric, number>;

type Direction = "up_good" | "up_bad" | "neutral";
const METRICS: Array<{ key: WeekMetric; label: string; money?: boolean; direction: Direction; group: string }> = [
  { key: "newWorkspaces", label: "New workspaces", direction: "up_good", group: "Customers" },
  { key: "activeWorkspaces", label: "Active workspaces", direction: "up_good", group: "Customers" },
  { key: "accountsReached", label: "Accounts you reached out to", direction: "up_good", group: "Customers" },
  { key: "firstTimePayers", label: "First-time paying workspaces", direction: "up_good", group: "Money" },
  { key: "netCents", label: "Net money in", money: true, direction: "up_good", group: "Money" },
  { key: "refundedCents", label: "Refunded", money: true, direction: "up_bad", group: "Money" },
  { key: "deployments", label: "Deployments run by customers", direction: "up_good", group: "Product use" },
  { key: "failedDeployments", label: "Failed deployments", direction: "up_bad", group: "Product use" },
  { key: "aiCalls", label: "AI requests", direction: "up_good", group: "Product use" },
  { key: "incidentsOpened", label: "Customer incidents opened", direction: "up_bad", group: "Product use" },
  { key: "supportConversations", label: "Support conversations", direction: "neutral", group: "Support and automation" },
  { key: "passedToYou", label: "Passed to you by V19 Support", direction: "up_bad", group: "Support and automation" },
  { key: "automaticActions", label: "Things V19 did automatically", direction: "neutral", group: "Support and automation" },
];

export type Tone = "good" | "bad" | "neutral";
export interface WeekRow { key: WeekMetric; label: string; group: string; money: boolean; thisWeek: number; lastWeek: number; changePct: number | null; tone: Tone }
export interface WeekReview { from: string; to: string; rows: WeekRow[]; highlights: string[] }

/** How the founder's notes of the last 30 days turned out, from outreachOutcomes; null when not read. */
export interface NotesWorked { notes: number; worked: number }

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);

export function weekReview(thisWeek: WeekCounts, lastWeek: WeekCounts, now: Date, notesWorked?: NotesWorked | null): WeekReview {
  const rows: WeekRow[] = METRICS.map((m) => {
    const a = Math.max(0, thisWeek[m.key] ?? 0), b = Math.max(0, lastWeek[m.key] ?? 0);
    const changePct = b > 0 ? Math.round(((a - b) / b) * 100) : null;
    const tone: Tone = a === b || m.direction === "neutral" ? "neutral" : (a > b) === (m.direction === "up_good") ? "good" : "bad";
    return { key: m.key, label: m.label, group: m.group, money: Boolean(m.money), thisWeek: a, lastWeek: b, changePct, tone };
  });
  const by = new Map(rows.map((r) => [r.key, r]));
  const highlights: string[] = [];
  const v = (k: WeekMetric) => by.get(k)!;
  if (v("firstTimePayers").thisWeek > 0) highlights.push(`${v("firstTimePayers").thisWeek} workspace${v("firstTimePayers").thisWeek === 1 ? "" : "s"} paid for the first time.`);
  if (v("netCents").thisWeek !== v("netCents").lastWeek) highlights.push(`Net money in was ${usd(v("netCents").thisWeek)}, ${v("netCents").thisWeek > v("netCents").lastWeek ? "up" : "down"} from ${usd(v("netCents").lastWeek)}.`);
  if (v("newWorkspaces").thisWeek > 0) highlights.push(`${v("newWorkspaces").thisWeek} new workspace${v("newWorkspaces").thisWeek === 1 ? "" : "s"} signed up.`);
  if (v("accountsReached").thisWeek > 0) highlights.push(`You reached out to ${v("accountsReached").thisWeek} account${v("accountsReached").thisWeek === 1 ? "" : "s"}.`);
  if (notesWorked && notesWorked.notes > 0) highlights.push(notesLine(notesWorked));
  if (v("passedToYou").thisWeek > 0) highlights.push(`V19 Support passed ${v("passedToYou").thisWeek} conversation${v("passedToYou").thisWeek === 1 ? "" : "s"} to you.`);
  const failed = v("failedDeployments"), runs = v("deployments");
  if (runs.thisWeek >= 3 && failed.thisWeek / runs.thisWeek >= 0.3) highlights.push(`${Math.round((failed.thisWeek / runs.thisWeek) * 100)}% of customer deployments failed.`);
  // A jump in failures is worth saying even when the share stays low: it is often one release or one connector.
  else if (failed.thisWeek >= 3 && failed.thisWeek >= failed.lastWeek * 2) highlights.push(`Failed customer deployments rose to ${failed.thisWeek} from ${failed.lastWeek}.`);
  if (v("incidentsOpened").thisWeek > 0) highlights.push(`${v("incidentsOpened").thisWeek} customer incident${v("incidentsOpened").thisWeek === 1 ? " was" : "s were"} opened.`);
  if (highlights.length === 0) highlights.push("A quiet week: no new paying workspaces, sign-ups, escalations or incidents.");
  return { from: new Date(now.getTime() - 7 * 86_400_000).toISOString(), to: now.toISOString(), rows, highlights };
}

/** One plain line on whether personal notes are working; facts from the records, never a cause. */
export function notesLine({ notes, worked }: NotesWorked): string {
  const accounts = `${notes} account${notes === 1 ? "" : "s"} you reached in the last 30 days`;
  if (notes === 1) return `The account you reached in the last 30 days ${worked ? "came back, paid or stopped cancelling since your note" : "has not come back, paid or stopped cancelling yet"}.`;
  if (worked === 0) return `None of the ${accounts} has come back, paid or stopped cancelling yet.`;
  return `${worked} of the ${accounts} came back, paid or stopped cancelling since your note.`;
}
