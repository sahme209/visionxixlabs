/**
 * Trust Center document library and subprocessor change log.
 *
 * - Every "download" document is generated from the same source files the Trust Center renders,
 *   so a downloaded copy can never disagree with the page.
 * - "on_request" documents are sent by V19 Support after a request through the contact page.
 * - "not_available" documents do not exist yet; they are listed so a reviewer doesn't have to ask.
 * - The subprocessor change log only records real changes with their date. Never back-date one.
 */
import { AWS_SUBPROCESSOR, SUBPROCESSORS } from "./trustCenter";

export const DOCUMENT_LIBRARY_LAST_REVIEWED = "2026-12-07";

export type DocumentAccess = "download" | "on_request" | "not_available";

export interface TrustDocument {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly access: DocumentAccess;
  readonly detail: string;
  /** Download link for "download" documents; a page to read for the others, if there is one. */
  readonly href?: string;
  readonly updated: string;
}

export const TRUST_DOCUMENTS: ReadonlyArray<TrustDocument> = [
  { id: "review-pack", title: "Complete security review pack", kind: "ZIP", access: "download", detail: "Every downloadable document below in one file, except the feeds and the live status CSVs, with a README and a SHA-256 manifest to check them.", href: "/trust/review-pack.zip", updated: "2026-12-06" },
  { id: "summary", title: "One-page trust summary", kind: "Page (print to PDF)", access: "download", detail: "Company details, assurance status, control counts, known gaps, subprocessors and documents on one printable page.", href: "/trust/summary", updated: "2026-12-07" },
  { id: "profile", title: "Trust profile (machine-readable)", kind: "JSON", access: "download", detail: "Company details, assurance status, every control and questionnaire answer, subprocessors, policies and documents in one JSON file for vendor-risk tools.", href: "/trust/profile.json", updated: "2026-12-07" },
  { id: "controls", title: "Security control library", kind: "CSV", access: "download", detail: "Every V19 control with status, evidence and our mapping to SOC 2 and ISO/IEC 27001:2022.", href: "/trust/controls.csv", updated: "2026-12-05" },
  { id: "responsibility", title: "Shared responsibility matrix", kind: "CSV", access: "download", detail: "Twelve security areas: what V19 does, what your team does and what changes if you self-host, with the status of the controls behind each.", href: "/trust/responsibility.csv", updated: "2026-12-06" },
  { id: "crosswalk", title: "Change-management framework crosswalk", kind: "CSV", access: "download", detail: "The seven change controls V19 measures, mapped to DORA, SOX, SOC 2, PCI DSS, ISO 27001, HIPAA, HITRUST and NIST SP 800-53.", href: "/change-safety/crosswalk.csv", updated: "2026-12-06" },
  { id: "questionnaire", title: "Security questionnaire (SIG Lite / CAIQ style)", kind: "CSV", access: "download", detail: "Answers to the questions a vendor review asks, including the No and Partial ones.", href: "/trust/security-questionnaire.csv", updated: "2026-12-07" },
  { id: "soc2", title: "SOC 2 self-assessment", kind: "CSV", access: "download", detail: "Our own assessment against the Trust Services Criteria. Not a SOC 2 report.", href: "/trust/soc2-self-assessment.csv", updated: "2026-12-01" },
  { id: "policies", title: "Security policies POL-01 to POL-07", kind: "Markdown", access: "download", detail: "All seven adopted policies in one file. Adopting a policy is not an audit.", href: "/trust/policies/all", updated: "2026-12-01" },
  { id: "dpa", title: "Data processing agreement template", kind: "Markdown", access: "download", detail: "Processor terms, security measures, breach notice and transfer clauses.", href: "/trust/dpa.md", updated: "2026-12-03" },
  { id: "incidents", title: "Incident list, last 12 months", kind: "CSV", access: "download", detail: "Every incident on the status page from the last 12 months: impact, components, whether a check or a person opened it, start and resolve times and duration. Live data, so it is not in the review pack.", href: "/status/incidents.csv", updated: "2026-12-06" },
  { id: "uptime-history", title: "Uptime history, last 90 days", kind: "CSV", access: "download", detail: "Each day overall and per component: hours checked, hours operational and hours that could not be checked, kept separate. Measured, not an SLA. Live data, so it is not in the review pack.", href: "/status/history.csv", updated: "2026-12-05" },
  { id: "accessibility", title: "Accessibility conformance report (WCAG 2.2 AA)", kind: "CSV", access: "download", detail: "Our own evaluation, laid out like the WCAG section of a VPAT.", href: "/trust/accessibility-report.csv", updated: "2026-12-03" },
  { id: "changes-feed", title: "Trust Center change feed", kind: "Atom", access: "download", detail: "Every security update, subprocessor change and document revision in one feed, for vendor-risk teams that re-review V19.", href: "/trust/changes.xml", updated: "2026-12-06" },
  { id: "subprocessor-feed", title: "Subprocessor change feed", kind: "Atom", access: "download", detail: "Subscribe in any feed reader to hear about subprocessor changes.", href: "/trust/subprocessors.xml", updated: "2026-12-05" },
  { id: "caiq", title: "Completed CAIQ v4.1 (CSA STAR Level 1)", kind: "Spreadsheet", access: "on_request", detail: "All 283 answers as submitted to the CSA STAR registry. Self-attested, not audited.", href: "/trust#csa-star", updated: "2026-12-03" },
  { id: "signed-dpa", title: "Countersigned DPA", kind: "PDF", access: "on_request", detail: "Send your company name and signer; the founder countersigns the template or reviews your own DPA.", href: "/trust/dpa", updated: "2026-12-03" },
  { id: "w9", title: "Form W-9", kind: "PDF", access: "on_request", detail: "Sent to your accounts payable team directly, because it contains the taxpayer ID.", href: "/trust#vendor-onboarding", updated: "2026-12-03" },
  { id: "soc2-report", title: "SOC 2 Type I or Type II report", kind: "Report", access: "not_available", detail: "No CPA firm has audited V19. We will start one when a customer's review needs it.", href: "/trust#soc2-self-assessment", updated: "2026-12-05" },
  { id: "pentest", title: "Third-party penetration test report", kind: "Report", access: "not_available", detail: "No independent penetration test has been done yet.", href: "/trust#assurance", updated: "2026-12-05" },
  { id: "insurance", title: "Certificate of insurance", kind: "PDF", access: "not_available", detail: "No cyber or general liability certificate is on file yet.", href: "/trust#vendor-onboarding", updated: "2026-12-05" },
];

const ACCESS_LABEL: Record<DocumentAccess, string> = { download: "Download", on_request: "On request", not_available: "Not available yet" };

export function documentAccessLabel(access: DocumentAccess): string {
  return ACCESS_LABEL[access];
}

export function trustDocument(id: string | undefined): TrustDocument | undefined {
  return id ? TRUST_DOCUMENTS.find((d) => d.id === id) : undefined;
}

/** Contact link that opens the Security topic with the request already written. */
export function documentRequestHref(doc: Pick<TrustDocument, "id">): string {
  return `/contact?topic=security&document=${encodeURIComponent(doc.id)}`;
}

/** The message a document request starts with. Only built from the fixed library, never from the URL. */
export function documentRequestMessage(doc: Pick<TrustDocument, "title">): string {
  return `Please send me: ${doc.title}.\n\nCompany:\nMy role:\nWhat the review is for:\n`;
}

export type SubprocessorChangeKind = "published" | "added" | "removed" | "changed";

export interface SubprocessorChange {
  readonly id: string;
  readonly date: string;
  readonly kind: SubprocessorChangeKind;
  readonly subprocessors: ReadonlyArray<string>;
  readonly summary: string;
  /**
   * For an added subprocessor: the first day it may process customer data. Must be at least
   * SUBPROCESSOR_NOTICE_DAYS after `date` unless `urgent` is set (DPA section 5 exception).
   */
  readonly inUseFrom?: string;
  /** Set only for an urgent security or availability change, with the reason in the summary. */
  readonly urgent?: boolean;
}

/** Days of notice before a new subprocessor processes customer data (DPA section 5). */
export const SUBPROCESSOR_NOTICE_DAYS = 14;

const addDays = (isoDate: string, days: number) => new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The last day a customer can object to an added subprocessor, the day before it is first used.
 * Null for anything other than an addition, or an addition with no start date.
 */
export function subprocessorObjectionDeadline(change: SubprocessorChange): string | null {
  if (change.kind !== "added" || !change.inUseFrom) return null;
  return addDays(change.inUseFrom, -1);
}

/** What is wrong with the change log against the DPA notice promise; empty when it holds. */
export function subprocessorChangeProblems(changes: ReadonlyArray<SubprocessorChange> = SUBPROCESSOR_CHANGES): string[] {
  const problems: string[] = [];
  for (const c of changes) {
    if (c.kind !== "added") continue;
    if (!c.inUseFrom) { problems.push(`${c.id}: an added subprocessor needs an inUseFrom date`); continue; }
    if (!c.urgent && c.inUseFrom < addDays(c.date, SUBPROCESSOR_NOTICE_DAYS)) problems.push(`${c.id}: in use from ${c.inUseFrom}, less than ${SUBPROCESSOR_NOTICE_DAYS} days after the notice on ${c.date}`);
  }
  return problems;
}

/**
 * What is wrong between the subprocessor list and the change log: every listed subprocessor
 * must be announced by exactly one entry (the first publication or its own "added" entry),
 * and no entry may announce one that is not listed. Empty when they agree.
 */
export function subprocessorCoverageProblems(changes: ReadonlyArray<SubprocessorChange> = SUBPROCESSOR_CHANGES, list: ReadonlyArray<{ name: string }> = SUBPROCESSORS): string[] {
  const problems: string[] = [];
  const listed = new Set(list.map((s) => s.name));
  const covered = new Map<string, number>();
  for (const c of changes) {
    if (c.kind !== "added" && c.kind !== "published") continue;
    for (const name of c.subprocessors) {
      if (!listed.has(name)) problems.push(`${c.id}: ${name} is not on the subprocessor list`);
      covered.set(name, (covered.get(name) ?? 0) + 1);
    }
  }
  for (const name of listed) {
    const n = covered.get(name) ?? 0;
    if (n === 0) problems.push(`${name} is on the subprocessor list but no change entry announces it`);
    if (n > 1) problems.push(`${name} is announced by ${n} change entries`);
  }
  return problems;
}

/** The line a reader sees under an added subprocessor: when it starts and the objection deadline. */
export function subprocessorChangeTiming(change: SubprocessorChange): string | null {
  const deadline = subprocessorObjectionDeadline(change);
  if (!deadline || !change.inUseFrom) return null;
  return change.urgent
    ? `In use from ${change.inUseFrom}, with less than ${SUBPROCESSOR_NOTICE_DAYS} days' notice because the change was urgent. You may still object.`
    : `In use from ${change.inUseFrom}. Object by ${deadline} if you have data protection grounds.`;
}

/**
 * Whether a listed subprocessor may handle customer data on `now`: true unless its latest
 * "added" entry has a start date still in the future. Paid services that run on that
 * subprocessor check this before taking a new purchase.
 */
export function subprocessorStartDate(name: string, changes: ReadonlyArray<SubprocessorChange> = SUBPROCESSOR_CHANGES): string | null {
  return changes.find((c) => c.kind === "added" && c.subprocessors.includes(name) && c.inUseFrom)?.inUseFrom ?? null;
}

/** The sentence shown where a paid service waits for its subprocessor's notice period to end. */
export function subprocessorNoticeWait(name: string, what: string, changes: ReadonlyArray<SubprocessorChange> = SUBPROCESSOR_CHANGES): string {
  const start = subprocessorStartDate(name, changes);
  const day = start ? new Date(`${start}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : "the date in the Trust Center";
  return `New customers can start ${what} from ${day}, ${SUBPROCESSOR_NOTICE_DAYS} days after we announced ${name} as a subprocessor. Existing customers can renew as usual.`;
}

export function subprocessorInUse(name: string, now: Date = new Date(), changes: ReadonlyArray<SubprocessorChange> = SUBPROCESSOR_CHANGES): boolean {
  const added = changes.find((c) => c.kind === "added" && c.subprocessors.includes(name) && c.inUseFrom);
  return !added || now.toISOString().slice(0, 10) >= added.inUseFrom!;
}

/**
 * Subprocessors announced but not yet handling customer data on `today` (YYYY-MM-DD, UTC),
 * soonest first: what a reviewer can still object to.
 */
export function upcomingSubprocessorAdditions(today: string, changes: ReadonlyArray<SubprocessorChange> = SUBPROCESSOR_CHANGES): SubprocessorChange[] {
  return changes.filter((c) => c.kind === "added" && !!c.inUseFrom && c.inUseFrom > today).sort((a, b) => (a.inUseFrom! < b.inUseFrom! ? -1 : 1));
}

/**
 * Subprocessors announced after the list was first published on 2026-12-03. Each has its own
 * "added" entry below, so the first-publication entry must not claim them.
 */
const ADDED_AFTER_FIRST_PUBLICATION: ReadonlyArray<string> = [AWS_SUBPROCESSOR];
const FIRST_PUBLISHED = SUBPROCESSORS.map((s) => s.name).filter((n) => !ADDED_AFTER_FIRST_PUBLICATION.includes(n));

/** Newest first. Add an entry at least 14 days before a new subprocessor receives customer data (DPA section 5). */
export const SUBPROCESSOR_CHANGES: ReadonlyArray<SubprocessorChange> = [
  {
    id: "2026-12-07-aws-added",
    date: "2026-12-07",
    kind: "added",
    subprocessors: [AWS_SUBPROCESSOR],
    inUseFrom: "2026-12-21",
    summary: "Amazon Web Services (us-east-2, Ohio) added for V19's own servers: the V19-run servers and the sealed 7-year archive that a workspace buys, and later the website and service API when traffic moves from Vercel. AWS should have been on this list when those two paid services were first offered; that was our omission. New purchases of both are paused until AWS may handle customer data, and traffic will not move from Vercel before then. Since 2026-12-06 AWS has run only V19's staging and not-yet-public copies of the service and V19's own test machine; customer traffic is not sent to them.",
  },
  {
    id: "2026-12-03-published",
    date: "2026-12-03",
    kind: "published",
    subprocessors: FIRST_PUBLISHED,
    summary: `First publication of the subprocessor list on the Trust Center, verified against the code and configuration: ${FIRST_PUBLISHED.length} subprocessors with purpose, data and location for each.`,
  },
];

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** Atom feed of subprocessor changes, so a customer can subscribe instead of checking the page. */
export function subprocessorFeed(siteUrl: string, changes: ReadonlyArray<SubprocessorChange> = SUBPROCESSOR_CHANGES): string {
  const updated = `${changes[0]?.date ?? DOCUMENT_LIBRARY_LAST_REVIEWED}T00:00:00Z`;
  const entries = changes.map((c) => `  <entry>
    <id>${xml(`${siteUrl}/trust#subprocessor-change-${c.id}`)}</id>
    <title>${xml(`Subprocessors ${c.kind}: ${c.subprocessors.join(", ")}`)}</title>
    <link href="${xml(`${siteUrl}/trust#subprocessor-changes`)}"/>
    <published>${c.date}T00:00:00Z</published>
    <updated>${c.date}T00:00:00Z</updated>
    <content type="text">${xml([c.summary, subprocessorChangeTiming(c)].filter(Boolean).join(" "))}</content>
  </entry>`).join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${xml(`${siteUrl}/trust/subprocessors.xml`)}</id>
  <title>V19 subprocessor changes</title>
  <link rel="self" href="${xml(`${siteUrl}/trust/subprocessors.xml`)}"/>
  <link href="${xml(`${siteUrl}/trust#subprocessors`)}"/>
  <updated>${updated}</updated>
  <author><name>Vision XIX Labs LLC</name></author>
${entries}
</feed>
`;
}
