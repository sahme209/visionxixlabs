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

/**
 * Changes on or after the review date. The review day itself is included, because a change
 * published later that day may have been missed. An invalid date returns every change.
 */
export function trustChangesSince(since: string | null | undefined, changes: ReadonlyArray<TrustChange> = trustChanges()): TrustChange[] {
  return isReviewDate(since) ? changes.filter((c) => c.date >= since) : [...changes];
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
