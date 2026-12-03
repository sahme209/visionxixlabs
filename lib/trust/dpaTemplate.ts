/**
 * Data processing agreement template for the hosted V19 service. One source for the
 * /trust/dpa page and the /trust/dpa.md download. It is a template: nothing here binds
 * either party until both sign. Keep it consistent with the Terms (app/terms), the
 * incident response plan (POL-04: notice within 72 hours of confirmed exposure) and the
 * subprocessor list in lib/trust/trustCenter.ts.
 */

export const DPA_VERSION = "1";
export const DPA_LAST_REVIEWED = "2026-12-03";

export interface DpaSection {
  readonly id: string;
  readonly title: string;
  readonly paragraphs: ReadonlyArray<string>;
  readonly items?: ReadonlyArray<string>;
}

export const DPA_INTRO =
  "This Data Processing Agreement (\"DPA\") forms part of the agreement between Vision XIX Labs LLC (\"V19\", \"we\") and the customer named in the signature block (\"Customer\") for the hosted V19 service (the \"Agreement\", which is the Terms of Service unless the parties signed a separate agreement). It applies when V19 processes Customer Personal Data on the Customer's behalf.";

export const DPA_SECTIONS: ReadonlyArray<DpaSection> = [
  {
    id: "definitions",
    title: "1. Definitions",
    paragraphs: [
      "\"Customer Personal Data\" means personal data in Customer Data (as defined in the Agreement) that V19 processes for the Customer to provide the hosted V19 service. \"Data Protection Law\" means the laws that apply to that processing, which may include the GDPR, the UK GDPR, the Swiss FADP and US state privacy laws such as the CCPA. \"Subprocessor\" means a third party V19 engages that processes Customer Personal Data. \"Security Incident\" means a breach of security leading to accidental or unlawful destruction, loss, alteration, unauthorized disclosure of, or access to, Customer Personal Data. Other terms have the meanings given in Data Protection Law.",
    ],
  },
  {
    id: "roles",
    title: "2. Roles and instructions",
    paragraphs: [
      "The Customer is the controller (or a processor acting for its own controller) and V19 is the processor (or subprocessor). V19 processes Customer Personal Data only on the Customer's documented instructions, which are the Agreement, this DPA and the Customer's use and configuration of the service. V19 will tell the Customer if it believes an instruction breaks Data Protection Law. V19 does not sell or share Customer Personal Data, use it for targeted advertising, combine it with other data except as the service requires, or use it to train AI models.",
    ],
  },
  {
    id: "confidentiality",
    title: "3. Confidentiality",
    paragraphs: [
      "V19 ensures that every person it authorizes to process Customer Personal Data is bound by confidentiality obligations and accesses it only as needed to provide the service, support the Customer or meet legal obligations.",
    ],
  },
  {
    id: "security",
    title: "4. Security",
    paragraphs: [
      "V19 maintains the technical and organizational measures in Annex 2, which are designed to protect Customer Personal Data. V19 may update those measures as long as the overall level of protection does not decrease.",
    ],
  },
  {
    id: "subprocessors",
    title: "5. Subprocessors",
    paragraphs: [
      "The Customer gives general authorization for V19 to use the Subprocessors listed at visionxixlabs.com/trust#subprocessors on the date this DPA is signed (Annex 3). V19 imposes data protection obligations on each Subprocessor that are no less protective than this DPA and remains responsible for its Subprocessors.",
      "V19 will add a new Subprocessor to that list at least 14 days before it processes Customer Personal Data, except where an urgent change is needed to keep the service secure or available, in which case V19 updates the list as soon as possible. If the Customer gave a notice email address when signing, V19 also emails it. The Customer may object on reasonable data protection grounds within that period. The parties will discuss the objection in good faith; if it is not resolved, the Customer may stop using the affected part of the service or terminate the Agreement.",
    ],
  },
  {
    id: "assistance",
    title: "6. Assistance and data subject requests",
    paragraphs: [
      "V19 will promptly forward to the Customer any request it receives from a data subject about Customer Personal Data and will not answer it except as the Customer instructs. Taking into account the nature of the processing, V19 will reasonably help the Customer respond to data subject requests and carry out data protection impact assessments and prior consultations. Workspace owners can export all workspace data as JSON at any time from Audit & Security in the cockpit.",
    ],
  },
  {
    id: "incidents",
    title: "7. Security incidents",
    paragraphs: [
      "V19 will notify the Customer without undue delay, and in any case within 72 hours, after confirming a Security Incident affecting Customer Personal Data. The notice will describe, as far as then known, what happened, the categories and approximate number of data subjects and records concerned, the likely consequences, and the measures taken or proposed. V19 will provide further information as it becomes available and take reasonable steps to contain and remedy the incident. Notice is not an acknowledgment of fault.",
    ],
  },
  {
    id: "deletion",
    title: "8. Return and deletion",
    paragraphs: [
      "The Customer can export its workspace data at any time, and for 30 days after the Agreement ends. V19 will delete Customer Personal Data from active systems within 30 days of the Customer's written request after the Agreement ends, and in any case within 90 days of termination, matching section 6 of the Terms. Copies in database restore history expire on the database provider's normal schedule and are not restored except to recover the service. V19 may keep data the law requires it to keep, and will continue to protect it under this DPA.",
    ],
  },
  {
    id: "audits",
    title: "9. Information and audits",
    paragraphs: [
      "V19 makes available the information reasonably needed to show compliance with this DPA, including the security questionnaire, SOC 2 self-assessment, adopted security policies and CSA STAR Level 1 self-assessment published at visionxixlabs.com/trust. V19 does not hold a SOC 2 report, ISO 27001 certificate or third-party penetration test report, and the Customer acknowledges that these self-assessments are not independent audits.",
      "If that information is not enough to meet a requirement of Data Protection Law or a regulator, the Customer may, at its own cost, audit V19's compliance with this DPA once in any 12-month period (or after a Security Incident), with at least 30 days' written notice, during business hours, without disrupting the service or accessing other customers' data, and under confidentiality obligations. An audit may be carried out by an independent auditor who is not a competitor of V19.",
    ],
  },
  {
    id: "transfers",
    title: "10. International transfers",
    paragraphs: [
      "The hosted V19 service stores and processes Customer Personal Data in the United States. To the extent Customer Personal Data subject to the GDPR, UK GDPR or Swiss FADP is transferred to V19 in a country without an adequacy decision, the parties incorporate by reference the Standard Contractual Clauses adopted by the European Commission in Decision 2021/914, Module Two (controller to processor) or Module Three (processor to processor) as applicable, with: clause 7 (docking) included; clause 9 option 2 (general authorization) with the notice period in section 5; the optional wording in clause 11 omitted; clauses 17 and 18 governed by and decided in the courts of Ireland; and Annexes I and II completed by Annexes 1 and 2 of this DPA. For UK data, the UK International Data Transfer Addendum applies, and for Swiss data, references to the GDPR are read as references to the FADP and the competent authority is the Swiss FDPIC.",
    ],
  },
  {
    id: "us-privacy",
    title: "11. US state privacy laws",
    paragraphs: [
      "Where the CCPA or a similar US state law applies, V19 acts as a service provider or processor. It processes Customer Personal Data only for the business purposes in the Agreement, will not retain, use or disclose it outside the direct business relationship, will notify the Customer if it can no longer meet these obligations, and allows the Customer to take reasonable steps to stop unauthorized use.",
    ],
  },
  {
    id: "general",
    title: "12. General",
    paragraphs: [
      "This DPA lasts as long as V19 processes Customer Personal Data. Each party's liability under this DPA is subject to the limitations in the Agreement, except where Data Protection Law does not allow it. If this DPA conflicts with the Agreement, this DPA controls for the processing of Customer Personal Data; the Standard Contractual Clauses control over both where they apply. This DPA is governed by the law that governs the Agreement, except as the Standard Contractual Clauses require.",
    ],
  },
];

export const DPA_ANNEXES: ReadonlyArray<DpaSection> = [
  {
    id: "annex-1",
    title: "Annex 1. Details of processing",
    paragraphs: [],
    items: [
      "Data exporter: the Customer, as named in the signature block. Data importer: Vision XIX Labs LLC, 262 Quay Dr, Lawrenceville, GA 30044, United States; contact through visionxixlabs.com/contact.",
      "Subject matter and purpose: providing the hosted V19 deployment governance service under the Agreement, including support.",
      "Duration: the term of the Agreement plus the deletion period in section 8.",
      "Nature of processing: storing, organizing, retrieving, displaying, transmitting to services the Customer connects, and deleting.",
      "Data subjects: the Customer's workspace members and invited users, and people named in the records the Customer brings into V19 (for example authors of commits, tickets, approvals and deployments).",
      "Categories of personal data: names, email addresses, account and user IDs from sign-in and connected tools, role and approval history, IP addresses and device details in session and audit records, and any personal data in content the Customer adds (tickets, release notes, prompts).",
      "Special categories: none intended. The service is not designed for health, payment card or other special category data, and the Customer will not send it.",
      "Frequency: continuous while the Customer uses the service.",
    ],
  },
  {
    id: "annex-2",
    title: "Annex 2. Technical and organizational measures",
    paragraphs: [],
    items: [
      "Encryption: TLS for data in transit; database encrypted at rest by the provider; connector credentials and customer AI provider keys encrypted with AES-256-GCM before storage.",
      "Access control in the product: role-based access checked on every request, single sign-on (OIDC and SAML) with domain proof, optional or required two-step sign-in, SCIM deprovisioning, scoped API keys that expire within 90 days.",
      "Access control at V19: individual accounts with two-factor authentication on every company system and quarterly access reviews (policy POL-02).",
      "Logging: an audit log of user and admin actions with actor, action, time and outcome, exportable by the Customer.",
      "Change management: every change goes through a pull request with required type checks and tests; signed desktop releases with SBOMs and build provenance (policy POL-03).",
      "Vulnerability management: dependency audits on every change and on a schedule; critical issues patched within 7 days and high within 30 days; public vulnerability reporting.",
      "Resilience: database point-in-time restore and snapshots; any previous deployment can be restored (policy POL-07).",
      "Incident response: documented plan with customer notification (policy POL-04).",
      "AI: prompts go only to the provider the workspace allows; owners can restrict providers or turn workspace AI off; customer data is not used for model training.",
    ],
  },
  {
    id: "annex-3",
    title: "Annex 3. Subprocessors",
    paragraphs: ["The Subprocessors listed at visionxixlabs.com/trust#subprocessors on the date this DPA is signed, with the purpose, data and location shown for each."],
  },
];

export const DPA_SIGNING_NOTE =
  "This is a template. It becomes binding only when both parties sign it. To sign, send it through the contact page with your company details and signer; a countersigned copy comes back from the founder. If your company uses its own DPA, send that instead. This template is not legal advice; have your own counsel review it.";

export function dpaMarkdown(): string {
  const block = (s: DpaSection) => [`## ${s.title}`, "", ...s.paragraphs.flatMap((p) => [p, ""]), ...(s.items ?? []).map((i) => `- ${i}`), s.items ? "" : null].filter((l): l is string => l !== null);
  return [
    `# Data Processing Agreement (template, version ${DPA_VERSION})`,
    "",
    `Vision XIX Labs LLC · hosted V19 service · last reviewed ${DPA_LAST_REVIEWED}`,
    "",
    `> ${DPA_SIGNING_NOTE}`,
    "",
    DPA_INTRO,
    "",
    ...DPA_SECTIONS.flatMap(block),
    ...DPA_ANNEXES.flatMap(block),
    "## Signatures",
    "",
    "| | Customer | Vision XIX Labs LLC |",
    "|---|---|---|",
    "| Name | | |",
    "| Title | | |",
    "| Company | | Vision XIX Labs LLC |",
    "| Notice email for new subprocessors | | — |",
    "| Date | | |",
    "| Signature | | |",
    "",
  ].join("\n");
}
