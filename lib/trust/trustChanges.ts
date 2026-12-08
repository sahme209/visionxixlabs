/**
 * "What changed since your last review": every dated change the Trust Center already publishes
 * (security updates, subprocessor changes and document revisions) in one list a reviewer can
 * filter by the date of their last vendor review. It only re-reads the existing data files, so
 * it can never show a change that is not published elsewhere on the Trust Center.
 */
import { SUBPROCESSOR_CHANGES, TRUST_DOCUMENTS, documentAccessLabel } from "./documentLibrary";
import { SECURITY_UPDATES, securityUpdateKindLabel } from "./securityUpdates";

export type TrustChangeSource = "update" | "subprocessor" | "document";

export interface TrustChange {
  readonly id: string;
  readonly date: string;
  readonly source: TrustChangeSource;
  /** Short label for the kind of change, such as "Product" or "Subprocessors published". */
  readonly label: string;
  readonly title: string;
  readonly detail: string;
  readonly href: string;
}

export const TRUST_CHANGES_PATH = "/trust/changes";
export const TRUST_CHANGES_FEED_PATH = "/trust/changes.xml";

const SOURCE_LABEL: Record<TrustChangeSource, string> = {
  update: "Security update",
  subprocessor: "Subprocessor change",
  document: "Document",
};

export function trustChangeSourceLabel(source: TrustChangeSource): string {
  return SOURCE_LABEL[source];
}

const SOURCE_ORDER: Record<TrustChangeSource, number> = { subprocessor: 0, update: 1, document: 2 };

/** Every published change, newest first; on the same day subprocessor changes come first. */
export function trustChanges(): TrustChange[] {
  const updates: TrustChange[] = SECURITY_UPDATES.map((u) => ({
    id: `update-${u.id}`,
    date: u.date,
    source: "update",
    label: securityUpdateKindLabel(u.kind),
    title: u.title,
    detail: u.body,
    href: u.href,
  }));
  const subprocessors: TrustChange[] = SUBPROCESSOR_CHANGES.map((c) => ({
    id: `subprocessor-${c.id}`,
    date: c.date,
    source: "subprocessor",
    label: `Subprocessors ${c.kind}`,
    title: c.subprocessors.join(", "),
    detail: c.summary,
    href: "/trust#subprocessor-changes",
  }));
  const documents: TrustChange[] = TRUST_DOCUMENTS.map((d) => ({
    id: `document-${d.id}`,
    date: d.updated,
    source: "document",
    label: `${documentAccessLabel(d.access)} · ${d.kind}`,
    title: d.title,
    detail: d.detail,
    href: d.href ?? "/trust#documents",
  }));
  return [...subprocessors, ...updates, ...documents].sort(
    (a, b) => (a.date === b.date ? SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] : a.date < b.date ? 1 : -1),
  );
}

/** A real calendar date written as YYYY-MM-DD. */
export function isReviewDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** One-tap review periods, so a reviewer doesn't have to type a date. */
export const REVIEW_PERIODS: ReadonlyArray<{ readonly label: string; readonly days: number }> = [
  { label: "Last 7 days", days: 7 },
  { label: "Last 30 days", days: 30 },
  { label: "Last 90 days", days: 90 },
  { label: "Last 12 months", days: 365 },
];

/** The review date that starts a period ending today, both as YYYY-MM-DD in UTC. */
export function reviewDateDaysAgo(today: string, days: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * Changes on or after the review date. The review day itself is included, because a change
 * published later that day may have been missed. An invalid date returns every change.
 */
export function trustChangesSince(since: string | null | undefined, changes: ReadonlyArray<TrustChange> = trustChanges()): TrustChange[] {
  return isReviewDate(since) ? changes.filter((c) => c.date >= since) : [...changes];
}

export const TRUST_CHANGE_SOURCES: ReadonlyArray<TrustChangeSource> = ["update", "subprocessor", "document"];

/** A change type from a URL such as ?type=subprocessor; anything else means every type. */
export function isTrustChangeSource(value: string | null | undefined): value is TrustChangeSource {
  return value === "update" || value === "subprocessor" || value === "document";
}

/** Only one type of change, or every change when no valid type is given. */
export function trustChangesOfType(type: string | null | undefined, changes: ReadonlyArray<TrustChange>): TrustChange[] {
  return isTrustChangeSource(type) ? changes.filter((c) => c.source === type) : [...changes];
}

export function trustChangeCounts(changes: ReadonlyArray<TrustChange>): Record<TrustChangeSource, number> {
  const counts: Record<TrustChangeSource, number> = { update: 0, subprocessor: 0, document: 0 };
  for (const c of changes) counts[c.source] += 1;
  return counts;
}

/** The date of the newest published change, for the "up to" line on the page. */
export function latestTrustChangeDate(changes: ReadonlyArray<TrustChange> = trustChanges()): string {
  return changes[0]?.date ?? "";
}

/** What a returning visitor has not seen yet: the browser keeps the change ids it showed last time. */
export interface TrustVisitMemory {
  readonly visited: string;
  readonly ids: ReadonlyArray<string>;
}

export interface UnseenTrustChanges {
  readonly count: number;
  readonly subprocessorChanges: number;
  readonly lastVisit: string;
  readonly href: string;
  readonly text: string;
}

/** Reads what the browser stored; anything malformed counts as a first visit. */
export function parseTrustVisitMemory(raw: string | null | undefined): TrustVisitMemory | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object") return null;
    const { visited, ids } = v as { visited?: unknown; ids?: unknown };
    if (typeof visited !== "string" || !isReviewDate(visited) || !Array.isArray(ids) || !ids.every((i) => typeof i === "string")) return null;
    return { visited, ids: ids as string[] };
  } catch {
    return null;
  }
}

export function trustVisitMemory(today: string, changes: ReadonlyArray<TrustChange> = trustChanges()): TrustVisitMemory {
  return { visited: today, ids: changes.map((c) => c.id) };
}

/**
 * Changes published since the visitor's last look, counted exactly by id so a change added later
 * on the same day still counts and nothing they saw counts twice. Subprocessor changes are named
 * first because they can start an objection window. Null on a first visit or when nothing is new.
 */
export function unseenTrustChanges(memory: TrustVisitMemory | null, changes: ReadonlyArray<TrustChange> = trustChanges()): UnseenTrustChanges | null {
  if (!memory) return null;
  const seen = new Set(memory.ids);
  const unseen = changes.filter((c) => !seen.has(c.id));
  if (unseen.length === 0) return null;
  const subprocessorChanges = unseen.filter((c) => c.source === "subprocessor").length;
  const noun = unseen.length === 1 ? "change" : "changes";
  const sub = subprocessorChanges === 0 ? "" : `, including ${subprocessorChanges} subprocessor ${subprocessorChanges === 1 ? "change" : "changes"}`;
  return {
    count: unseen.length,
    subprocessorChanges,
    lastVisit: memory.visited,
    href: `${TRUST_CHANGES_PATH}?since=${memory.visited}`,
    text: `${unseen.length} new ${noun} since your last visit on ${memory.visited}${sub}`,
  };
}

function csvCell(value: string): string {
  // A leading =, +, - or @ would run as a formula in a spreadsheet, so it is quoted away.
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** The filtered changes as a CSV to attach to a vendor re-review. */
export function trustChangesCsv(changes: ReadonlyArray<TrustChange>, origin = "https://visionxixlabs.com"): string {
  const header = ["Date", "Type", "Kind", "Title", "Detail", "Link"];
  const rows = changes.map((c) => [
    c.date,
    trustChangeSourceLabel(c.source),
    c.label,
    c.title,
    c.detail,
    /^https?:\/\//.test(c.href) ? c.href : `${origin}${c.href}`,
  ]);
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/**
 * Every Trust Center change as one Atom feed, for a vendor-risk team that wants to hear about
 * security updates, subprocessor changes and document revisions without re-checking the page.
 * An entry's id includes its date, so a document revised again shows up as a new entry.
 */
export function trustChangesFeed(siteUrl: string, changes: ReadonlyArray<TrustChange> = trustChanges()): string {
  const origin = siteUrl.replace(/\/$/, "");
  const updated = `${changes[0]?.date ?? latestTrustChangeDate(changes)}T00:00:00Z`;
  const entries = changes.map((c) => `  <entry>
    <id>${xml(`${origin}${TRUST_CHANGES_PATH}#${c.id}-${c.date}`)}</id>
    <title>${xml(`${trustChangeSourceLabel(c.source)}: ${c.title}`)}</title>
    <link href="${xml(/^https?:\/\//.test(c.href) ? c.href : `${origin}${c.href}`)}"/>
    <category term="${c.source}" label="${xml(c.label)}"/>
    <published>${c.date}T00:00:00Z</published>
    <updated>${c.date}T00:00:00Z</updated>
    <content type="text">${xml(c.detail)}</content>
  </entry>`).join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${xml(`${origin}${TRUST_CHANGES_FEED_PATH}`)}</id>
  <title>V19 Trust Center changes</title>
  <subtitle>Security updates, subprocessor changes and document revisions published on the V19 Trust Center.</subtitle>
  <link rel="self" href="${xml(`${origin}${TRUST_CHANGES_FEED_PATH}`)}"/>
  <link href="${xml(`${origin}${TRUST_CHANGES_PATH}`)}"/>
  <updated>${updated}</updated>
  <author><name>Vision XIX Labs LLC</name></author>
${entries}
</feed>
`;
}
