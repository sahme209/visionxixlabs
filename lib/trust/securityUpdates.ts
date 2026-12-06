/**
 * Dated security and trust changes that a reviewer may want to know about, newest first.
 * Only record a change after it has shipped to main, with the date it merged; never back-date
 * or announce planned work here. Each entry links to where the change can be checked.
 */

export type SecurityUpdateKind = "product" | "assurance" | "policy" | "transparency";

export interface SecurityUpdate {
  readonly id: string;
  readonly date: string;
  readonly kind: SecurityUpdateKind;
  readonly title: string;
  readonly body: string;
  readonly href: string;
}

export const SECURITY_UPDATES: ReadonlyArray<SecurityUpdate> = [
  { id: "2026-12-06-nist-800-53", date: "2026-12-06", kind: "transparency", title: "Change-management page for NIST SP 800-53", body: "NIST SP 800-53 Rev. 5 CM-3, AC-5 and CP-10 now have their own page, readiness check, sample evidence pack and one-page brief, and are an eighth framework in the regulator evidence pack and crosswalk. The page says plainly that V19 holds no FedRAMP authorization.", href: "/change-safety/nist-800-53" },
  { id: "2026-12-06-shared-responsibility", date: "2026-12-06", kind: "transparency", title: "Shared responsibility matrix", body: "Twelve security areas, each with what V19 does, what your team does and what changes if you self-host, and the real status of the controls behind it, including the ones not in place yet. Also in the review pack as a CSV.", href: "/trust/responsibility" },
  { id: "2026-12-06-component-badges", date: "2026-12-06", kind: "transparency", title: "Status badge for one component", body: "Add ?component= to the status badge to show only the part of V19 you depend on, such as AI models or Slack and Teams notifications. An unknown component returns an error instead of a green badge.", href: "/status#status-subscribe" },
  { id: "2026-12-06-maintenance-calendar", date: "2026-12-06", kind: "transparency", title: "Maintenance windows in your own calendar", body: "Subscribe to /status/maintenance.ics in Google Calendar, Outlook or Apple Calendar to see every scheduled V19 maintenance window next to your own changes. Completed windows stay for 30 days; cancelled ones are removed.", href: "/status/maintenance.ics" },
  { id: "2026-12-06-iso-hitrust-pages", date: "2026-12-06", kind: "transparency", title: "Change-management pages for ISO 27001 and HITRUST", body: "ISO/IEC 27001:2022 control 8.32 and HITRUST CSF 10.k and 09.aa now have their own pages, with the readiness check, a sample evidence pack and a one-page brief. Both say plainly that we hold neither certification.", href: "/change-safety/iso-27001" },
  { id: "2026-12-05-leaving-and-full-export", date: "2026-12-05", kind: "transparency", title: "If you leave V19, and a complete workspace export", body: "Owners can download every workspace record with no row limit, as a ZIP with a SHA-256 checksum for each file; secrets are never included and each download is audited. A new page sets out the steps to leave, what we keep and for how long, refunds, and source-code escrow for annual commitments, offered on request with no escrow agent signed yet.", href: "/trust/leaving" },
  { id: "2026-12-05-profile-availability", date: "2026-12-05", kind: "transparency", title: "Availability in the machine-readable trust profile", body: "profile.json now states that no uptime or support SLA is offered, that figures are measured rather than promised, and links the status page, the 90-day history CSV, the incident feed and every status endpoint.", href: "/trust/profile.json" },
  { id: "2026-12-05-regulation-briefs", date: "2026-12-05", kind: "transparency", title: "One-page change-management brief per regulation", body: "For SOX, PCI DSS, HIPAA, DORA and SOC 2: what each asks of change management, our mapping of seven change controls to it, how the evidence pack is built and where V19 stops, on one printable page. Our own reading, not legal advice.", href: "/change-safety/sox/brief" },
  { id: "2026-12-05-statuspage-full-api", date: "2026-12-05", kind: "transparency", title: "Every Statuspage v2 endpoint for status tools", body: "Components, open and recent incidents, and upcoming, active and recent maintenance are now served alongside summary.json, all from the same data as /status. Resolved incidents stay in the recent list; cancelled maintenance is never listed.", href: "/status/api/v2/incidents.json" },
  { id: "2026-12-05-uptime-history-csv", date: "2026-12-05", kind: "transparency", title: "90-day uptime history as a CSV", body: "Each day of the last 90, overall and per component, with the hours checked, the hours operational, the hours that could not be checked kept separate, and incidents started. Today counts only the hours elapsed so far.", href: "/status/history.csv" },
  { id: "2026-12-05-statuspage-json", date: "2026-12-05", kind: "transparency", title: "Status in the format status aggregators read", body: "Our status, incidents and maintenance are published as Statuspage v2 summary.json and status.json, so aggregators and chat integrations can follow V19 with no custom code. A check that could not run is shown as degraded, never as operational.", href: "/status/api/v2/summary.json" },
  { id: "2026-12-05-trust-changes", date: "2026-12-05", kind: "transparency", title: "What changed since your last review", body: "Enter the date of your last vendor review to see every security update, subprocessor change and document revision published since, with a CSV for your file.", href: "/trust/changes" },
  { id: "2026-12-05-trust-profile", date: "2026-12-05", kind: "transparency", title: "Machine-readable trust profile for vendor-risk tools", body: "The whole Trust Center as one JSON file: assurance status with no certifications claimed, every control and questionnaire answer including the gaps, subprocessors, policies and documents, each linking back to where it can be checked.", href: "/trust/profile.json" },
  { id: "2026-12-05-review-pack", date: "2026-12-05", kind: "transparency", title: "One-file review pack and a questionnaire assistant", body: "Every downloadable document in one ZIP with a SHA-256 manifest, and a page that matches a pasted questionnaire to the answers we already publish. It never writes new answers, and the questions stay in the browser.", href: "/trust/questionnaire-assistant" },
  { id: "2026-12-05-control-library", date: "2026-12-05", kind: "transparency", title: "Security control library and document library", body: "Every control with its status, evidence and our SOC 2 and ISO/IEC 27001:2022 mapping, including the ones not in place yet. Documents can be downloaded or requested in one step, and the change-management framework crosswalk is published.", href: "/trust#controls" },
  { id: "2026-12-03-trust-center", date: "2026-12-03", kind: "transparency", title: "Trust Center, DPA template and disclosure policy", body: "Subprocessor list, downloadable policies, SOC 2 self-assessment, data processing agreement template, and a vulnerability disclosure policy with safe harbor and security.txt.", href: "/trust#subprocessors" },
  { id: "2026-12-03-csa-star", date: "2026-12-03", kind: "assurance", title: "CAIQ v4.1 submitted for CSA STAR Level 1", body: "All 283 questions answered and submitted to the CSA STAR registry. Level 1 is a self-assessment, not an audit.", href: "/trust#csa-star" },
  { id: "2026-12-03-audit-streaming", date: "2026-12-03", kind: "product", title: "Audit streaming to Elastic and syslog", body: "Audit events can stream to Elasticsearch or to syslog over TLS in CEF format, alongside the existing destinations, with a test send to check the connection.", href: "/docs/audit-logs" },
  { id: "2026-12-03-sso-enforcement", date: "2026-12-03", kind: "product", title: "Company sign-in enforced on existing sessions", body: "When an owner requires company sign-in, desktop and browser sessions that did not use it must sign in again. Sign-in can start from the IdP portal, and SCIM provisioning was checked against the standard.", href: "/docs/sso-setup" },
  { id: "2026-12-03-role-templates", date: "2026-12-03", kind: "product", title: "Least-privilege role templates", body: "Auditor, Approver, Operator and Admin templates, so a workspace can give people only the access their job needs.", href: "/docs/members" },
  { id: "2026-12-03-status-history", date: "2026-12-03", kind: "transparency", title: "Public status history per component", body: "90 days of history for each component, with a page and timeline for every incident.", href: "/status" },
  { id: "2026-12-03-accessibility", date: "2026-12-03", kind: "assurance", title: "WCAG 2.2 AA self-evaluation", body: "Accessibility checks run in CI, and a conformance report laid out like a VPAT is published. It is a self-evaluation; no third party has reviewed it.", href: "/trust#accessibility" },
  { id: "2026-12-01-policies", date: "2026-12-01", kind: "policy", title: "Security policies version 1 adopted", body: "Seven written policies, from information security to business continuity. Adopting a policy is not an audit.", href: "/trust#policies" },
];

const KIND_LABEL: Record<SecurityUpdateKind, string> = { product: "Product", assurance: "Assurance", policy: "Policy", transparency: "Transparency" };

export function securityUpdateKindLabel(kind: SecurityUpdateKind): string {
  return KIND_LABEL[kind];
}
