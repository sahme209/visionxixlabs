/**
 * Source of truth for the Trust Center sections that are not a questionnaire or a report:
 * subprocessors, the services a customer connects themselves, the published security
 * policies, the CSA STAR self-assessment status and the vulnerability disclosure policy.
 *
 * Every claim here must match the code and the adopted policies in docs/security-policies.
 * Never describe an audit, certification or registry listing that does not exist yet.
 */

export const TRUST_CENTER_LAST_REVIEWED = "2026-12-07";

/** Name used for AWS in the subprocessor list and change log. */
export const AWS_SUBPROCESSOR = "Amazon Web Services";

export interface Subprocessor {
  readonly name: string;
  readonly purpose: string;
  readonly data: string;
  readonly location: string;
}

/** Vendors that process customer data for the hosted V19 service (verified against lib/ and app/ on 2026-12-03). */
export const SUBPROCESSORS: ReadonlyArray<Subprocessor> = [
  { name: "Vercel", purpose: "Hosting of the website and service API; website analytics only if a visitor accepts optional measurement", data: "Request data in transit, application logs, page-view events", location: "United States (US East)" },
  { name: "Neon", purpose: "Managed PostgreSQL database", data: "Workspace records, audit log, encrypted connector credentials", location: "United States (AWS us-east-1)" },
  { name: "Stripe", purpose: "Billing and payments", data: "Billing contact and payment details (held by Stripe)", location: "United States" },
  { name: "Resend", purpose: "Transactional email and support email", data: "Recipient email address and message content", location: "United States" },
  { name: "AI model providers (directly or through Vercel AI Gateway)", purpose: "Agent and analysis features you choose to use", data: "The prompt and context you send; workspaces can select or restrict the provider", location: "Depends on the provider selected" },
  { name: "DeepInfra", purpose: "Free starter AI actions, which run on the open-weights DeepSeek V4 Flash model", data: "The prompt and context of a starter action. Owners can turn workspace AI off, which also stops starter actions", location: "United States" },
  { name: "GitHub", purpose: "Hosting of desktop release files", data: "Download requests", location: "United States" },
  { name: AWS_SUBPROCESSOR, purpose: "V19's own servers: V19-run servers and the sealed 7-year archive that a workspace buys, and, once traffic moves from Vercel, the website and service API. Before that, only V19's staging and not-yet-public copies of the service and its own test machine", data: "For V19-run servers, the apps and data the customer deploys to them. For the sealed archive, sealed audit windows (events and records), kept in a write-once bucket. For the service copies, request data in transit and application logs", location: "United States (AWS us-east-2, Ohio)" },
];

/**
 * Services that receive data only because a customer connects them or signs in with them.
 * They act under the customer's own agreement with that service, so they are listed
 * separately from subprocessors rather than hidden.
 */
export const CUSTOMER_CONNECTED_SERVICES: ReadonlyArray<{ name: string; when: string }> = [
  { name: "Google, GitHub, Amazon Cognito or your own OIDC/SAML provider", when: "When a person signs in with that account. V19 receives the name, email address and account ID the provider shares." },
  { name: "GitHub and the CI and deployment tools you link (for example Buildkite, CircleCI or Azure Pipelines)", when: "When you connect them. V19 reads and writes only what the connection's permissions allow." },
  { name: "AWS, Azure and Google Cloud", when: "When you connect a cloud account or let a pipeline exchange a V19 token for a short-lived cloud role." },
  { name: "Slack and Microsoft Teams", when: "When you connect them for approvals and notifications. Messages pass through Slack or Microsoft's bot service." },
  { name: "Your own AI provider key", when: "When a workspace uses its own key, prompts go to that provider under your contract with it." },
];

export interface SecurityPolicy {
  readonly id: string;
  readonly slug: string;
  readonly file: string;
  readonly title: string;
  readonly summary: string;
}

export const SECURITY_POLICY_VERSION = "1";
export const SECURITY_POLICY_ADOPTED = "2026-12-01";

/** The seven adopted policies in docs/security-policies, published as downloads. */
export const SECURITY_POLICIES: ReadonlyArray<SecurityPolicy> = [
  { id: "POL-01", slug: "pol-01", file: "01-information-security.md", title: "Information Security Policy", summary: "Principles, data classification and acceptable use." },
  { id: "POL-02", slug: "pol-02", file: "02-access-control.md", title: "Access Control Policy", summary: "Who can reach which company system, two-factor sign-in and quarterly access reviews." },
  { id: "POL-03", slug: "pol-03", file: "03-change-management.md", title: "Change Management Policy", summary: "Pull requests, required checks, migrations, releases and patch timelines." },
  { id: "POL-04", slug: "pol-04", file: "04-incident-response.md", title: "Incident Response Plan", summary: "Severity levels, response steps and customer notification within 72 hours of confirmed exposure." },
  { id: "POL-05", slug: "pol-05", file: "05-risk-assessment.md", title: "Risk Assessment Policy", summary: "How risks are rated and treated, with the initial risk register." },
  { id: "POL-06", slug: "pol-06", file: "06-vendor-management.md", title: "Vendor Management Policy", summary: "How vendors are checked before they handle customer data, and reviewed yearly." },
  { id: "POL-07", slug: "pol-07", file: "07-business-continuity.md", title: "Business Continuity and Disaster Recovery Plan", summary: "Backup, restore and recovery targets (internal targets, not an SLA)." },
];

export function securityPolicyBySlug(slug: string): SecurityPolicy | undefined {
  return SECURITY_POLICIES.find((p) => p.slug === slug);
}

/** Header placed at the top of each downloaded policy so a copy read on its own is not mistaken for an audit. */
export function policyDownloadHeader(policy: SecurityPolicy): string {
  return [
    `<!-- Vision XIX Labs LLC · ${policy.id} ${policy.title} · version ${SECURITY_POLICY_VERSION}, adopted ${SECURITY_POLICY_ADOPTED} -->`,
    `> Published at https://visionxixlabs.com/trust#policies. This is an internal policy adopted by Vision XIX Labs LLC. It is not an audit report or a certification, and adopting it does not make V19 SOC 2 or ISO 27001 compliant. References to \`README.md\`, \`reviews/\` and \`incidents/\` are to internal records, available on request.`,
    "",
  ].join("\n");
}

/** CSA STAR Level 1 is a self-assessment. Keep the status literal: submitted is not listed. */
export const CSA_STAR = {
  level: "Level 1 (self-assessment)",
  questionnaire: "CAIQ v4.1",
  submitted: "2026-12-03",
  status: "submitted" as "submitted" | "listed",
  answers: { yes: 144, no: 104, notApplicable: 35, total: 283 },
  registryUrl: "https://cloudsecurityalliance.org/star/registry",
} as const;

export function csaStarStatusText(): string {
  return CSA_STAR.status === "listed"
    ? `Listed on the CSA STAR registry (${CSA_STAR.level}).`
    : `Submitted to the CSA STAR registry on ${CSA_STAR.submitted}; the listing appears once CSA finishes its review.`;
}

/** Vulnerability disclosure policy shown on the Trust Center and pointed to by security.txt. */
export const DISCLOSURE = {
  inScope: [
    "visionxixlabs.com and its subdomains, including the cockpit and the V19 service API",
    "The V19 desktop app for macOS, Windows and Linux, and its update and pairing flows",
    "The V19 SDKs and command-line tool published from github.com/sahme209/visionxixlabs",
  ],
  outOfScope: [
    "Denial-of-service, load or spam testing",
    "Social engineering, phishing or physical attacks on people or offices",
    "Findings in third-party services (Vercel, Neon, Stripe, GitHub and others); report those to the vendor",
    "Missing best-practice headers or banners with no demonstrated security impact",
  ],
  rules: [
    "Use only accounts and workspaces you own or are allowed to test. Never access, change or delete another customer's data; if you reach it by accident, stop and tell us.",
    "Do not run automated scans that degrade the service for others.",
    "Give us a reasonable time to fix the issue before you share it publicly, and coordinate the date with us.",
  ],
  expectations: [
    "We aim to acknowledge a report within 3 business days and to keep you updated until it is resolved. These are goals, not a contractual commitment.",
    "We fix confirmed issues by severity, following our change management policy: critical issues within 7 days and high within 30 days where the fix is ours to make.",
    "With your permission, we credit you when we publish the fix.",
  ],
  safeHarbor:
    "If you act in good faith and follow these rules, we will not pursue legal action against you for your research and will treat it as authorized. There is no paid bug bounty program.",
} as const;
