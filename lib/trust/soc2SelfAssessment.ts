/**
 * Self-assessment of V19 against the AICPA SOC 2 Trust Services Criteria (2017, revised points
 * of focus 2022). This is NOT a SOC 2 report: no CPA firm has examined these controls. The page
 * must always say so, and statuses must be honest: a one-person company has real gaps in the
 * organizational criteria, and listing them is the point.
 */

export type Soc2Status = "in_place" | "partial" | "gap";

export interface Soc2Criterion {
  readonly id: string;
  readonly title: string;
  readonly status: Soc2Status;
  readonly controls: string;
  readonly gaps: string;
  readonly evidence: string;
}

export const SOC2_SELF_ASSESSMENT_LAST_REVIEWED = "2026-12-01";

export const SOC2_SELF_ASSESSMENT: ReadonlyArray<Soc2Criterion> = [
  { id: "CC1", title: "Control environment", status: "gap", controls: "Founder-led company with written product safety principles and a published trust page.", gaps: "No board or independent oversight, no employee background checks or security training program, no written code of conduct.", evidence: "/trust" },
  { id: "CC2", title: "Communication and information", status: "partial", controls: "Public trust page, subprocessor list, data flow, security.txt and a vulnerability reporting channel. Product documentation for every feature.", gaps: "No formal internal policy set (information security, acceptable use) or annual policy acknowledgment.", evidence: "/trust#report-vulnerability" },
  { id: "CC3", title: "Risk assessment", status: "gap", controls: "Dependency audits and automated update pull requests surface supply-chain risk.", gaps: "No documented annual risk assessment or fraud risk assessment.", evidence: "/trust#security-review" },
  { id: "CC4", title: "Monitoring activities", status: "partial", controls: "Automated tests, type checks and builds on every change; public status page; scheduled dependency audits.", gaps: "No independent evaluation of controls; no internal audit.", evidence: "/status" },
  { id: "CC5", title: "Control activities", status: "partial", controls: "Controls are enforced in code: closed-union types for roles and states, required checks before merge, two-person approval for policy-as-code changes.", gaps: "Controls are not written up as policies with owners and review dates.", evidence: "/docs/governance-approvals" },
  { id: "CC6", title: "Logical and physical access", status: "in_place", controls: "SSO (OIDC/SAML) with domain proof, optional or required MFA, SCIM deprovisioning, role-based access, scoped API keys that expire within 90 days, TLS in transit, AES-256-GCM for stored credentials, encryption at rest by the database provider. Physical security is inherited from Vercel and Neon (AWS).", gaps: "No periodic user access review is recorded; no customer-managed keys.", evidence: "/docs/sso-setup" },
  { id: "CC7", title: "System operations", status: "partial", controls: "Audit log of user and administrator actions with SIEM export, a public status page, signed and notarized desktop releases with SBOM and build provenance.", gaps: "No written incident response plan or tabletop exercise; no third-party penetration test.", evidence: "/docs/audit-logs" },
  { id: "CC8", title: "Change management", status: "partial", controls: "Every change goes through a pull request with type checks, tests and a production build; releases are built in CI from tagged source and published only after owner approval.", gaps: "Pull requests are usually reviewed by automated checks rather than a second person, because the team is small.", evidence: "/docs/enterprise-deployment#verify" },
  { id: "CC9", title: "Risk mitigation and vendors", status: "partial", controls: "Subprocessor list with purpose and data for each vendor; vendors chosen are themselves SOC 2 audited (Vercel, Neon, Stripe).", gaps: "No vendor review records or cyber insurance.", evidence: "/trust#subprocessors" },
  { id: "A1", title: "Availability", status: "partial", controls: "Managed database with point-in-time restore and snapshots; hosting on Vercel's managed platform; public status page.", gaps: "No uptime commitment, no tested restore, no documented business continuity plan.", evidence: "/status" },
  { id: "C1", title: "Confidentiality", status: "partial", controls: "Encryption in transit and at rest, organization access checks (end-to-end tenant isolation is not independently verified), secret redaction in logs and notifications, no training on customer data, owner-controlled AI providers.", gaps: "Workspace deletion is done on request rather than self-service; no customer-set retention periods.", evidence: "/trust#hosting-and-health-data" },
];

const STATUS_LABEL: Record<Soc2Status, string> = { in_place: "In place", partial: "Partly in place", gap: "Gap" };

export function soc2StatusLabel(status: Soc2Status): string {
  return STATUS_LABEL[status];
}

function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function soc2SelfAssessmentCsv(origin = "https://visionxixlabs.com"): string {
  const header = ["Criterion", "Title", "Status", "Controls in V19", "Known gaps", "Evidence", "Basis"];
  const rows = SOC2_SELF_ASSESSMENT.map((c) =>
    [c.id, c.title, soc2StatusLabel(c.status), c.controls, c.gaps, `${origin}${c.evidence}`, `Self-assessed ${SOC2_SELF_ASSESSMENT_LAST_REVIEWED}; not audited`].map(cell).join(","),
  );
  return [header.map(cell).join(","), ...rows].join("\r\n") + "\r\n";
}
