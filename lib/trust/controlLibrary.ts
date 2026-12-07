/**
 * V19's own security controls, as shown on the Trust Center control board and in /trust/controls.csv.
 *
 * Honesty rules (same as the rest of lib/trust):
 * - "in_place" only when the control exists today in code, configuration or an adopted policy, and
 *   the evidence link shows where. "partial" when part of it exists. "not_yet" when it does not.
 * - Every status is V19's own assessment. Nothing here has been audited by a third party, and the
 *   framework columns are our mapping, not a certification.
 * - Keep this consistent with lib/trust/soc2SelfAssessment.ts and lib/trust/securityQuestionnaire.ts.
 */

export const CONTROL_LIBRARY_LAST_REVIEWED = "2026-12-07";

export type ControlStatus = "in_place" | "partial" | "not_yet";
export type ControlCategory = "infrastructure" | "product" | "internal" | "organizational" | "data";

export interface TrustControl {
  readonly id: string;
  readonly title: string;
  readonly category: ControlCategory;
  readonly status: ControlStatus;
  /** What exists today, or what is missing, in plain words. */
  readonly detail: string;
  /** Where a reviewer can check it (a public page, document or policy). */
  readonly evidence: string;
  /** Our mapping to framework references. Not a certification. */
  readonly soc2?: string;
  readonly iso27001?: string;
}

export const CONTROL_CATEGORIES: ReadonlyArray<{ id: ControlCategory; label: string; summary: string }> = [
  { id: "infrastructure", label: "Infrastructure", summary: "Hosting, encryption and backups." },
  { id: "product", label: "Product security", summary: "Sign-in, access, audit and AI controls in V19 itself." },
  { id: "internal", label: "Engineering and operations", summary: "How V19 is built, released, patched and watched." },
  { id: "organizational", label: "Organizational", summary: "Policies, people, risk and vendors." },
  { id: "data", label: "Data and privacy", summary: "Subprocessors, contracts, export and deletion." },
];

export const TRUST_CONTROLS: ReadonlyArray<TrustControl> = [
  // Infrastructure
  { id: "INF-01", category: "infrastructure", status: "in_place", title: "Encryption in transit", detail: "All traffic to the website, cockpit, API and desktop app uses TLS.", evidence: "/trust/dpa#annex-2", soc2: "CC6.7", iso27001: "A.8.24" },
  { id: "INF-02", category: "infrastructure", status: "in_place", title: "Database encrypted at rest", detail: "The managed PostgreSQL database (Neon on AWS us-east-1) is encrypted at rest by the provider.", evidence: "/trust#subprocessors", soc2: "CC6.1", iso27001: "A.8.24" },
  { id: "INF-03", category: "infrastructure", status: "in_place", title: "Stored credentials encrypted", detail: "Connector credentials, customer AI provider keys and values kept in V19 Secrets are encrypted with AES-256-GCM before they are stored. V19 Secrets values are never shown again, not even to owners; only the workloads that name them receive them.", evidence: "/trust/dpa#annex-2", soc2: "CC6.1", iso27001: "A.8.24" },
  { id: "INF-04", category: "infrastructure", status: "in_place", title: "Physical security inherited from providers", detail: "V19 owns no hardware or data centres. Physical security comes from Vercel and Neon (AWS), and from 2026-12-21 directly from Amazon Web Services for the V19-run servers and the sealed archive; each publishes its own SOC 2 report.", evidence: "/trust#subprocessors", soc2: "CC6.4", iso27001: "A.7.1" },
  { id: "INF-05", category: "infrastructure", status: "in_place", title: "Point-in-time restore and snapshots", detail: "The database keeps point-in-time restore history and scheduled snapshots, and any previous website deployment can be restored.", evidence: "/trust/policies/pol-07", soc2: "A1.2", iso27001: "A.8.13" },
  { id: "INF-06", category: "infrastructure", status: "not_yet", title: "Tested restore", detail: "No full restore from backup has been tested yet. The continuity plan (POL-07) sets the targets.", evidence: "/trust/policies/pol-07", soc2: "A1.3", iso27001: "A.8.13" },
  { id: "INF-07", category: "infrastructure", status: "partial", title: "Encryption key management", detail: "The keys that encrypt stored credentials and V19 Secrets values are kept as encrypted deployment settings, never in the code or the database, and only the running service and the account owner can read them. They are not yet rotated on a schedule, and there is no hardware security module. The database's own at-rest keys are managed by Neon.", evidence: "/trust#hosting-and-health-data", soc2: "CC6.1", iso27001: "A.8.24" },

  // Product security
  { id: "PRD-01", category: "product", status: "in_place", title: "Company sign-in (SSO)", detail: "OIDC and SAML per workspace. Each email domain must be proven with a DNS record and a test sign-in must pass before activation.", evidence: "/docs/sso-setup", soc2: "CC6.1", iso27001: "A.8.5" },
  { id: "PRD-02", category: "product", status: "in_place", title: "Two-step sign-in", detail: "Two-step sign-in is available to every user and an owner can require it for the workspace.", evidence: "/docs/members#sso", soc2: "CC6.1", iso27001: "A.8.5" },
  { id: "PRD-03", category: "product", status: "in_place", title: "SCIM deprovisioning", detail: "Removing a person in Entra ID, Okta or another SCIM 2.0 directory signs them out of every session and suspends access at once.", evidence: "/docs/members#scim", soc2: "CC6.2", iso27001: "A.5.18" },
  { id: "PRD-04", category: "product", status: "in_place", title: "Role-based access on every request", detail: "Every request is checked against the person's workspace and role. Roles are a closed set, so an unknown role is refused.", evidence: "/docs/members", soc2: "CC6.3", iso27001: "A.5.15" },
  { id: "PRD-05", category: "product", status: "in_place", title: "Scoped, expiring API keys", detail: "Each key carries only the scopes it needs, expires within 90 days and is recorded with every action it takes.", evidence: "/docs/api-keys", soc2: "CC6.1", iso27001: "A.5.17" },
  { id: "PRD-06", category: "product", status: "in_place", title: "Audit log with SIEM export", detail: "User and admin actions are recorded with actor, action, time and outcome. Owners can export them as CSV or NDJSON, or poll a read-only API.", evidence: "/docs/audit-logs", soc2: "CC7.2", iso27001: "A.8.15" },
  { id: "PRD-07", category: "product", status: "in_place", title: "Two-person policy changes", detail: "Policy-as-code changes apply only after a different admin approves them; the proposer cannot approve their own change.", evidence: "/docs/governance-approvals", soc2: "CC8.1", iso27001: "A.8.32" },
  { id: "PRD-08", category: "product", status: "in_place", title: "Secret masking", detail: "Common secret formats are masked before they are stored or sent in notifications. Masking catches common formats, not every secret.", evidence: "/trust#assurance", soc2: "C1.1", iso27001: "A.8.11" },
  { id: "PRD-09", category: "product", status: "in_place", title: "Owner-controlled AI", detail: "Prompts go only to the provider the workspace allows; owners can restrict providers or turn workspace AI off. Customer data is not used to train models.", evidence: "/trust/dpa#annex-2", soc2: "C1.1", iso27001: "A.5.34" },
  { id: "PRD-10", category: "product", status: "not_yet", title: "Independent tenant-isolation test", detail: "Workspace isolation is enforced in code but has not been tested by an independent party.", evidence: "/trust#assurance", soc2: "CC6.1", iso27001: "A.8.3" },

  // Engineering and operations
  { id: "ENG-01", category: "internal", status: "in_place", title: "Every change through a pull request", detail: "Every change goes through a pull request with required type checks, tests and a production build before merge.", evidence: "/trust/policies/pol-03", soc2: "CC8.1", iso27001: "A.8.32" },
  { id: "ENG-02", category: "internal", status: "partial", title: "Second-person code review", detail: "Pull requests are usually reviewed by automated checks rather than a second person, because the team is small.", evidence: "/trust#soc2-self-assessment", soc2: "CC8.1", iso27001: "A.8.32" },
  { id: "ENG-03", category: "internal", status: "in_place", title: "Signed releases with SBOM and provenance", detail: "Desktop releases are built in CI from tagged source, signed (and notarized on macOS), and published with an SBOM and build provenance after owner approval.", evidence: "/docs/enterprise-deployment#verify", soc2: "CC8.1", iso27001: "A.5.21" },
  { id: "ENG-04", category: "internal", status: "in_place", title: "Dependency audits and patch deadlines", detail: "Dependencies are audited on every change and on a schedule. Critical issues are patched within 7 days and high within 30 days.", evidence: "/trust/policies/pol-03", soc2: "CC7.1", iso27001: "A.8.8" },
  { id: "ENG-05", category: "internal", status: "in_place", title: "Vulnerability disclosure", detail: "Published scope, rules and good-faith safe harbor, with a machine-readable security.txt. There is no paid bug bounty.", evidence: "/trust#report-vulnerability", soc2: "CC2.3", iso27001: "A.8.8" },
  { id: "ENG-06", category: "internal", status: "in_place", title: "Public status page", detail: "The service is checked every hour from inside, with 90-day history, incident timelines and an Atom feed. Unchecked hours are never counted as up.", evidence: "/status", soc2: "CC2.3", iso27001: "A.5.30" },
  { id: "ENG-07", category: "internal", status: "partial", title: "Incident response", detail: "A written plan with severity levels and customer notice within 72 hours of confirmed exposure. It has not yet been tested in a tabletop exercise.", evidence: "/trust/policies/pol-04", soc2: "CC7.4", iso27001: "A.5.24" },
  { id: "ENG-08", category: "internal", status: "not_yet", title: "Third-party penetration test", detail: "No independent penetration test has been done. We plan one once a customer's review needs it.", evidence: "/trust#assurance", soc2: "CC4.1", iso27001: "A.5.35" },
  { id: "ENG-09", category: "internal", status: "in_place", title: "Back office behind an owner passkey", detail: "V19's own admin and founder pages are reachable only by an owner account that also confirms with a passkey (an emailed one-time code is the alerted recovery path); the unlock lasts at most two hours and every attempt is audited and alerted. Scheduled jobs need a secret and fail closed without one.", evidence: "/trust/policies/pol-02", soc2: "CC6.1", iso27001: "A.8.2" },

  // Organizational
  { id: "ORG-01", category: "organizational", status: "in_place", title: "Written security policies", detail: "Seven policies (POL-01 to POL-07) were adopted on 2026-12-01 and are free to download.", evidence: "/trust#policies", soc2: "CC5.3", iso27001: "A.5.1" },
  { id: "ORG-02", category: "organizational", status: "not_yet", title: "Policy acknowledgment", detail: "No one has yet signed an acknowledgment of the adopted policies.", evidence: "/trust#soc2-self-assessment", soc2: "CC2.2", iso27001: "A.5.1" },
  { id: "ORG-03", category: "organizational", status: "partial", title: "Risk assessment", detail: "An initial risk register rates ten risks with a treatment for each. No fraud risk assessment has been done; the top risk is that one person holds all admin access.", evidence: "/trust/policies/pol-05", soc2: "CC3.2", iso27001: "6.1.2" },
  { id: "ORG-04", category: "organizational", status: "not_yet", title: "Quarterly access review", detail: "The access control policy requires a quarterly review of company system access. The first review has not happened yet.", evidence: "/trust/policies/pol-02", soc2: "CC6.2", iso27001: "A.5.18" },
  { id: "ORG-05", category: "organizational", status: "partial", title: "Vendor management", detail: "Vendors that handle customer data are listed with purpose, data and location, and the main ones publish SOC 2 reports. No yearly vendor review is recorded yet.", evidence: "/trust/policies/pol-06", soc2: "CC9.2", iso27001: "A.5.19" },
  { id: "ORG-06", category: "organizational", status: "not_yet", title: "Security awareness training", detail: "There is no formal security training program.", evidence: "/trust#soc2-self-assessment", soc2: "CC1.4", iso27001: "A.6.3" },
  { id: "ORG-07", category: "organizational", status: "not_yet", title: "Background checks", detail: "No background checks are done.", evidence: "/trust#soc2-self-assessment", soc2: "CC1.4", iso27001: "A.6.1" },
  { id: "ORG-08", category: "organizational", status: "not_yet", title: "Cyber insurance", detail: "V19 does not hold cyber insurance yet.", evidence: "/trust#soc2-self-assessment", soc2: "CC9.1" },

  // Data and privacy
  { id: "DAT-01", category: "data", status: "in_place", title: "Subprocessor list and change notice", detail: "Every vendor that handles customer data is listed with purpose, data and location. New subprocessors are added at least 14 days before use, with a change log and feed.", evidence: "/trust#subprocessors", soc2: "CC9.2", iso27001: "A.5.19" },
  { id: "DAT-02", category: "data", status: "in_place", title: "Data processing agreement", detail: "A DPA template with processor terms, security measures, Standard Contractual Clauses and US state privacy terms, countersigned on request.", evidence: "/trust/dpa", iso27001: "A.5.34" },
  { id: "DAT-03", category: "data", status: "in_place", title: "Breach notification commitment", detail: "Customers are notified within 72 hours of a confirmed security incident affecting their data (DPA section 7 and POL-04).", evidence: "/trust/dpa#incidents", soc2: "CC7.3", iso27001: "A.5.26" },
  { id: "DAT-04", category: "data", status: "in_place", title: "Workspace data export", detail: "Workspace owners can download all workspace data as JSON at any time from Audit & Security.", evidence: "/trust/dpa#assistance", iso27001: "A.5.34" },
  { id: "DAT-05", category: "data", status: "partial", title: "Deletion and retention", detail: "Data is deleted within 30 days of a request after the agreement ends. Deletion is done on request rather than self-service, and customers cannot set retention periods yet.", evidence: "/trust/dpa#deletion", soc2: "C1.2", iso27001: "A.8.10" },
];

const STATUS_LABEL: Record<ControlStatus, string> = { in_place: "In place", partial: "Partly in place", not_yet: "Not yet" };

export function controlStatusLabel(status: ControlStatus): string {
  return STATUS_LABEL[status];
}

export function controlCounts(controls: ReadonlyArray<TrustControl> = TRUST_CONTROLS): Record<ControlStatus, number> & { total: number } {
  const counts = { in_place: 0, partial: 0, not_yet: 0, total: controls.length };
  for (const c of controls) counts[c.status] += 1;
  return counts;
}

/** Filter used by the control board: category ("all" for every one), status and a free-text query. */
export function filterControls(
  controls: ReadonlyArray<TrustControl>,
  filter: { category?: ControlCategory | "all"; status?: ControlStatus | "all"; query?: string },
): TrustControl[] {
  const q = (filter.query ?? "").trim().toLowerCase();
  return controls.filter((c) =>
    (!filter.category || filter.category === "all" || c.category === filter.category) &&
    (!filter.status || filter.status === "all" || c.status === filter.status) &&
    (!q || [c.id, c.title, c.detail, c.soc2 ?? "", c.iso27001 ?? ""].some((v) => v.toLowerCase().includes(q))),
  );
}

function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function controlLibraryCsv(origin = "https://visionxixlabs.com"): string {
  const categoryLabel = new Map(CONTROL_CATEGORIES.map((c) => [c.id, c.label] as const));
  const header = ["Control", "Title", "Category", "Status", "Detail", "Evidence", "SOC 2 (our mapping)", "ISO/IEC 27001:2022 (our mapping)", "Basis"];
  const rows = TRUST_CONTROLS.map((c) =>
    [c.id, c.title, categoryLabel.get(c.category) ?? c.category, controlStatusLabel(c.status), c.detail, c.evidence.startsWith("/") ? `${origin}${c.evidence}` : c.evidence, c.soc2 ?? "", c.iso27001 ?? "", `Self-assessed ${CONTROL_LIBRARY_LAST_REVIEWED}; not audited`].map(cell).join(","),
  );
  return [header.map(cell).join(","), ...rows].join("\r\n") + "\r\n";
}
