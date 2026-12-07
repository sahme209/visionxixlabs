/**
 * Pre-filled answers to the questions a vendor security review asks (the common ground of
 * SIG Lite and CAIQ). One source for the trust page and the downloadable CSV, so the two can
 * never disagree. Answers must stay true to the shipped product: "No" and "Partial" are
 * answers, not gaps to paper over.
 */

export type QuestionnaireAnswer = "Yes" | "No" | "Partial";

export interface QuestionnaireItem {
  readonly id: string;
  readonly domain: string;
  readonly question: string;
  readonly answer: QuestionnaireAnswer;
  readonly detail: string;
  /** Where a reviewer can check the answer. Site-relative. */
  readonly reference: string;
}

export const QUESTIONNAIRE_LAST_REVIEWED = "2026-12-07";

export const SECURITY_QUESTIONNAIRE: ReadonlyArray<QuestionnaireItem> = [
  // Company and assurance
  { id: "GOV-01", domain: "Governance and assurance", question: "Do you hold a SOC 2 Type II report or ISO 27001 certificate?", answer: "No", detail: "No independent certification or active audit. Vision XIX Labs LLC is a small, founder-led company. A self-assessment against the SOC 2 Trust Services Criteria, with known gaps, is published instead.", reference: "/trust#soc2-self-assessment" },
  { id: "GOV-02", domain: "Governance and assurance", question: "Has an independent penetration test been performed in the last 12 months?", answer: "No", detail: "No third-party penetration test report is available. Dependency audits run on every change and on a schedule.", reference: "/trust#security-review" },
  { id: "GOV-03", domain: "Governance and assurance", question: "Do you publish a way to report vulnerabilities?", answer: "Yes", detail: "Through the Security topic on the contact page, with a machine-readable security.txt.", reference: "/trust#report-vulnerability" },
  { id: "GOV-04", domain: "Governance and assurance", question: "Do you list the subprocessors that handle customer data?", answer: "Yes", detail: "Vercel, Neon, Stripe, Resend, AI model providers you choose, DeepInfra for starter AI actions, GitHub for release downloads, and Amazon Web Services for V19's own servers (announced 2026-12-07, handling customer data from 2026-12-21). A new subprocessor is announced at least 14 days before it handles customer data, with its start date and the last day to object shown in the change log and feed.", reference: "/trust#subprocessors" },
  { id: "GOV-05", domain: "Governance and assurance", question: "Do you have written information security policies?", answer: "Yes", detail: "Seven policies (information security, access control, change management, incident response, risk assessment, vendor management, business continuity), version 1 adopted on 2026-12-01, downloadable from the Trust Center. Adoption is not an audit, and no policy acknowledgments have been collected yet.", reference: "/trust#policies" },
  { id: "GOV-06", domain: "Governance and assurance", question: "Do you provide an accessibility conformance report (VPAT or ACR)?", answer: "Partial", detail: "A self-evaluated WCAG 2.2 AA report, laid out like a VPAT, covers the website, web app and desktop app. It is not a third-party audit, and untested criteria are marked as not evaluated.", reference: "/trust#accessibility" },
  { id: "GOV-07", domain: "Governance and assurance", question: "Will you sign a data processing agreement?", answer: "Yes", detail: "A DPA template is published, with processor terms, security measures, 14 days' notice of new subprocessors, breach notice within 72 hours of confirmation, and EU Standard Contractual Clauses and the UK addendum. It binds once both parties sign; we can also review your own DPA.", reference: "/trust/dpa" },
  { id: "GOV-08", domain: "Governance and assurance", question: "Have you completed the CSA CAIQ or a STAR assessment?", answer: "Partial", detail: "All 283 CAIQ v4.1 questions answered and submitted to the CSA STAR registry for Level 1 on 2026-12-03. Level 1 is a self-assessment; there is no STAR Level 2 certification or attestation.", reference: "/trust#csa-star" },
  { id: "GOV-09", domain: "Governance and assurance", question: "Is the service FedRAMP authorized or listed on the FedRAMP Marketplace?", answer: "No", detail: "The hosted V19 service has no FedRAMP authorization and is not listed on the FedRAMP Marketplace. Teams assessed against NIST SP 800-53 can still use V19 to govern changes to their own systems, with an evidence pack mapped to CM-3, AC-5 and CP-10.", reference: "/change-safety/nist-800-53" },

  // Identity and access
  { id: "IAM-01", domain: "Identity and access", question: "Do you support single sign-on with our identity provider?", answer: "Yes", detail: "OIDC and SAML per workspace, after proving each email domain with a DNS record and passing a test sign-in. An owner can then require company sign-in for those domains, so people there can't use a password or social sign-in instead; existing desktop and browser sessions that didn't use it must sign in again. Sign-in can start from V19 or from your IdP's portal. Owners keep their usual sign-in as a break-glass path.", reference: "/docs/sso-setup" },
  { id: "IAM-02", domain: "Identity and access", question: "Do you support multi-factor authentication?", answer: "Yes", detail: "Authenticator-app codes with single-use recovery codes for password sign-in. With SSO, a workspace can require your IdP to assert MFA.", reference: "/docs/members#sso" },
  { id: "IAM-03", domain: "Identity and access", question: "Do you support automated user provisioning and deprovisioning (SCIM)?", answer: "Yes", detail: "SCIM 2.0 users and groups from Entra ID, Okta and others. Deprovisioning signs the person out of every desktop session at once. Provisioning never grants a role by itself; a group gives a role only after an owner maps it.", reference: "/docs/members#scim" },
  { id: "IAM-04", domain: "Identity and access", question: "Is access role-based with least privilege?", answer: "Yes", detail: "Workspace roles, scoped API keys that expire within 90 days, and policy changes that need a second admin's approval.", reference: "/docs/api-keys" },
  { id: "IAM-05", domain: "Identity and access", question: "How are passwords stored?", answer: "Yes", detail: "Hashed with bcrypt. Plain passwords are never stored or logged.", reference: "/trust#security-review" },
  { id: "IAM-06", domain: "Identity and access", question: "Do you support just-in-time privileged access and periodic access reviews?", answer: "Yes", detail: "Members ask for a higher role for a limited time with a reason; another owner or admin approves, nobody approves their own request, and the role ends on its own. Optional break-glass access lasts at most 60 minutes and is flagged for review. Access reviews list every member with a keep, revoke or investigate recommendation and produce a signed certification report. This is evidence for your own review, not an outside certification.", reference: "/docs/permissions-model#privileged-access" },
  { id: "IAM-07", domain: "Identity and access", question: "How is your own staff's administrative access protected?", answer: "Yes", detail: "V19's admin and founder pages answer only to an owner account that also confirms with a passkey (user verification required); the only fallback is a one-time code emailed to the owner, which also needs the authenticator code once a passkey exists and always sends an alert. An unlock lasts 30 minutes by default and at most two hours, every attempt is written to the audit log, and failed checks or passkey changes email the owner. Access to the hosting, database and cloud accounts is covered by the access control policy (POL-02); its first quarterly review has not happened yet.", reference: "/trust/policies/pol-02" },

  // Data protection
  { id: "DAT-01", domain: "Data protection", question: "Is customer data encrypted in transit?", answer: "Yes", detail: "TLS for all traffic between the desktop app, the website and the V19 service.", reference: "/trust#hosting-and-health-data" },
  { id: "DAT-02", domain: "Data protection", question: "Is customer data encrypted at rest?", answer: "Yes", detail: "The database is encrypted at rest by Neon. Connector credentials, your own AI provider keys and values kept in V19 Secrets are also encrypted with AES-256-GCM before they are stored, and a V19 Secrets value is never shown again once saved.", reference: "/trust#hosting-and-health-data" },
  { id: "DAT-03", domain: "Data protection", question: "Can we use our own encryption keys?", answer: "No", detail: "Customer-managed keys are not offered.", reference: "/trust#hosting-and-health-data" },
  { id: "DAT-08", domain: "Data protection", question: "How are encryption keys managed and rotated?", answer: "Partial", detail: "The database's at-rest keys are managed by Neon. The application keys that encrypt stored credentials and V19 Secrets values are kept as encrypted deployment settings, never in the code or the database, and only the running service and the account owner can read them. They are not yet rotated on a schedule, there is no hardware security module, and customer-managed keys are not offered.", reference: "/trust#hosting-and-health-data" },
  { id: "DAT-04", domain: "Data protection", question: "Where is customer data hosted? Is there an EU region?", answer: "Partial", detail: "United States only: Vercel US East and Neon PostgreSQL on AWS us-east-1. From 2026-12-21, V19-run servers and the sealed 7-year archive a workspace buys are on AWS us-east-2 (Ohio), and the website and service API will move there later. No EU or other regional option yet. A self-hosted V19 server keeps data on your own infrastructure.", reference: "/trust#hosting-and-health-data" },
  { id: "DAT-05", domain: "Data protection", question: "Can we export and delete our data?", answer: "Partial", detail: "Owners download every workspace record, with no row limit, as a ZIP of NDJSON files with a SHA-256 manifest from Audit & Security. Workspace deletion is done on request through support. A customer-set retention period (1 to 10 years) applies to audit history only; other records are kept until the workspace is deleted.", reference: "/trust/leaving" },
  { id: "DAT-06", domain: "Data protection", question: "Is customer data used to train AI models?", answer: "No", detail: "V19 does not train models on your data. Prompts go only to the AI provider your workspace selects, and owners can turn workspace AI off entirely.", reference: "/trust#data-flow" },
  { id: "DAT-07", domain: "Data protection", question: "Is the service suitable for health data (PHI) or cardholder data?", answer: "No", detail: "V19 is built for deployment records. It is not designed to store PHI, and V19 does not sign business associate agreements. Regulated teams can still use it to govern changes to their own systems, with HIPAA, HITRUST and PCI DSS evidence packs.", reference: "/trust#hosting-and-health-data" },

  // Logging and monitoring
  { id: "LOG-01", domain: "Logging and monitoring", question: "Do you keep an audit log of user and administrator actions?", answer: "Yes", detail: "Actor, action, reason, time and outcome for supported workflows. Kept for the life of the workspace unless an owner sets a retention period of 1 to 10 years; a shorter period waits 7 days, legal holds keep history, and removal happens only in whole sealed windows with a signature, so integrity checks still pass.", reference: "/docs/audit-logs#retention" },
  { id: "LOG-02", domain: "Logging and monitoring", question: "Can audit logs be sent to our SIEM?", answer: "Yes", detail: "Two ways. A read-only API for Splunk, Microsoft Sentinel, Datadog and others, with exactly-once paging and NDJSON. Or audit streams that V19 pushes in order within about five minutes to Splunk HEC, Datadog Logs, Elasticsearch, syslog over TLS (CEF), any HTTPS endpoint, or your own S3, Azure or Google bucket. Only the HTTPS endpoint is checked end to end so far; the others are marked preview until checked against a live account, so send a test event first.", reference: "/docs/audit-logs#siem" },
  { id: "LOG-03", domain: "Logging and monitoring", question: "Can audit logs be kept in immutable storage for several years?", answer: "Partial", detail: "V19 seals the audit trail into hash-checked windows every hour. Audit streams can deliver it to your own S3, Azure or Google bucket, where you set the immutability. The paid sealed 7-year archive keeps each window in V19's own S3 bucket in Object Lock compliance mode, which nobody can shorten or delete, V19 included; new purchases start from 2026-12-21, after the notice period for Amazon Web Services as a subprocessor. Without either, V19's own copy is in its database, not write-once storage.", reference: "/docs/audit-logs#sealed-archive" },

  // Incident response
  { id: "IR-01", domain: "Incident response", question: "Do you have a documented incident response plan, and has it been tested?", answer: "Partial", detail: "A written plan (POL-04) sets severity levels, response steps and customer notice. It has not yet been tested in a tabletop exercise.", reference: "/trust/policies/pol-04" },
  { id: "IR-02", domain: "Incident response", question: "Will you notify us of a security incident affecting our data, and how quickly?", answer: "Yes", detail: "Without undue delay and in any case within 72 hours of confirming a security incident affecting your personal data, as committed in the DPA template and POL-04.", reference: "/trust/dpa" },
  { id: "IR-03", domain: "Incident response", question: "Can you provide a list of service incidents from the last 12 months?", answer: "Yes", detail: "Every public incident that started in the last 12 months is downloadable as a CSV, with impact, components, start and resolve times, duration and how many minutes after the start the first public update went out. Each incident also has its own page with its update timeline, and the status page shows the median time to the first public update over the last 90 days. Add ?since=YYYY-MM-DD to the CSV to get only the incidents since your last review.", reference: "/status/incidents.csv" },

  // Resilience
  { id: "BCP-01", domain: "Business continuity", question: "Is customer data backed up?", answer: "Yes", detail: "The managed database keeps point-in-time restore history and snapshots. Restores have not been independently tested.", reference: "/trust#security-review" },
  { id: "BCP-02", domain: "Business continuity", question: "Do you offer an uptime or support SLA?", answer: "No", detail: "No contractual uptime or response-time SLA. Live service health and 90 days of measured history, including any downtime, are on the public status page, with 7, 30 and 90-day uptime for each component, the history as a CSV and an embeddable uptime badge (/status/uptime.svg). These are measurements of availability, not commitments.", reference: "/status" },

  // Software delivery
  { id: "SDL-01", domain: "Secure development", question: "Are code changes reviewed and tested before release?", answer: "Yes", detail: "Every change goes through a pull request with type checks, automated tests and a production build before it can merge.", reference: "/trust#security-review" },
  { id: "SDL-02", domain: "Secure development", question: "Do you scan dependencies for known vulnerabilities?", answer: "Yes", detail: "Dependency audits for the website, desktop app and Rust code run on each change and on a schedule, with automated update pull requests.", reference: "/trust#security-review" },
  { id: "SDL-03", domain: "Secure development", question: "Do you provide a software bill of materials (SBOM)?", answer: "Yes", detail: "A CycloneDX SBOM is published with every desktop release.", reference: "/docs/enterprise-deployment#verify" },
  { id: "SDL-04", domain: "Secure development", question: "Are installers signed, and can we verify where they were built?", answer: "Partial", detail: "macOS builds are signed with the Vision XIX Labs Apple Developer ID and notarized by Apple. The Microsoft Store edition is signed by Microsoft; the direct Windows installers are not Authenticode-signed. Every file has a GPG signature and is listed in SHA256SUMS. From version 0.1.31, every file also carries a GitHub build provenance attestation.", reference: "/docs/enterprise-deployment#verify" },

  // Endpoint deployment
  { id: "END-01", domain: "Endpoint deployment", question: "Can the desktop app be deployed silently through our MDM?", answer: "Yes", detail: "Microsoft Store and winget, MSI for Intune and Configuration Manager, and the macOS disk image for Intune, Jamf and Kandji, all with silent install options.", reference: "/docs/enterprise-deployment" },
  { id: "END-02", domain: "Endpoint deployment", question: "Can we lock the app's settings centrally?", answer: "Yes", detail: "Group Policy templates (ADMX), a macOS configuration profile or a policy file can restrict the app to your workspaces or your own V19 server, send people to company sign-in and turn off update notices.", reference: "/docs/enterprise-deployment#settings" },
];

const CSV_HEADER = ["ID", "Domain", "Question", "Answer", "Detail", "Reference"] as const;

function csvCell(value: string): string {
  // Quote every cell. A leading = + - @ would be read as a formula by spreadsheet apps, so it gets an apostrophe.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function questionnaireCsv(origin = "https://visionxixlabs.com"): string {
  const rows = SECURITY_QUESTIONNAIRE.map((q) =>
    [q.id, q.domain, q.question, q.answer, q.detail, `${origin}${q.reference}`].map(csvCell).join(","),
  );
  return [CSV_HEADER.map(csvCell).join(","), ...rows].join("\r\n") + "\r\n";
}
