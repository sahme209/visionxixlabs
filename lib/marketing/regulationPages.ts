/**
 * Public per-regulation pages (/change-safety/<slug>). Each page explains what one regulation or
 * framework asks of change management and which V19 records answer it. The control references come
 * straight from the regulator evidence pack (lib/compliance/regulatorPack.ts), so the page and the
 * file an auditor downloads can never disagree.
 *
 * Rules for this copy: describe only what V19 does today, paraphrase the regulation with a citation
 * and a link to the official text, never say V19 makes anyone compliant, never claim V19 holds a
 * certification, and never give legal advice.
 */
import { REGULATOR_CONTROLS, type ControlKey, type RegulatorFramework } from "@/lib/compliance/regulatorFrameworks";

export const REGULATION_PAGES_LAST_REVIEWED = "6 December 2026";

export interface RegulationPage {
  slug: string;
  framework: RegulatorFramework;
  /** Short name for links and buttons. */
  short: string;
  title: string;
  description: string;
  eyebrow: string;
  lead: string;
  appliesTo: string;
  /** What the rule asks, paraphrased, each with its citation. */
  asks: { cite: string; text: string }[];
  /** Notes shown under the control table, e.g. what the reference column means. */
  referenceNote: string;
  /** Where V19 stops: honest limits for this regulation. */
  limits: string[];
  /** Other V19 reports that help with this regulation beyond the change controls. */
  alsoHelps: { label: string; href: string; text: string }[];
  sources: { label: string; href: string }[];
}

/** How V19 produces the evidence for each control, in customer terms. Same for every framework. */
export const CONTROL_FEATURES: Record<ControlKey, { name: string; v19: string }> = {
  recorded: {
    name: "Every production change is recorded",
    v19: "Each deployment and each governed change (config, feature flag, policy, database, IAM, network, infrastructure) is stored with the environment, the commit or content hash and the person who asked for it. AI agents acting through the V19 gate are recorded the same way.",
  },
  authorized: {
    name: "Changes are authorized first",
    v19: "Branch policy is checked when the deployment is dispatched, approvals are bound to the exact commit, and environments can require a change window, respect a freeze, or require a Jira or ServiceNow ticket. Riskier changes need more approvers.",
  },
  tested: {
    name: "Changes are tested, and failures stop them",
    v19: "Blocking CI checks must pass for the exact commit before production. A production change reaches at most 10% of the fleet first and waits 15 minutes before widening (unless the environment sets its own limits); a reported health regression halts it.",
  },
  reviewed: {
    name: "Someone other than the author approves",
    v19: "The person who requested a deployment cannot approve it. A linked pull request or an approval from another person is kept as the review evidence; an environment can limit approvals to a named group.",
  },
  emergency: {
    name: "Emergency changes are agreed and documented",
    v19: "The emergency bypass needs a written reason and the agreement of a second owner or admin. Both people and the reason are recorded, and every bypass shows up as an exception in the reports.",
  },
  rollback: {
    name: "Every change has a way back",
    v19: "Non-code changes carry a rollback plan when they are submitted, and failed deployments record whether the rollback succeeded.",
  },
  unauthorized: {
    name: "Changes made around the process are caught",
    v19: "Send audit events from AWS CloudTrail, Azure Activity Log, Google Cloud, Kubernetes, Cloudflare or LaunchDarkly to V19. A production change that no V19 record explains is listed as unexplained, recorded in the audit log and sent to your webhooks; the pack shows whether someone acknowledged it.",
  },
};

/** The readiness self-check question for each control, asked about the visitor's process today. */
export const READINESS_QUESTIONS: Record<ControlKey, string> = {
  recorded: "Is every production change recorded with who asked for it and exactly what changed?",
  authorized: "Is every production change approved before it runs, under your change rules?",
  tested: "Do required tests pass on the exact version that reaches production?",
  reviewed: "Does someone other than the author approve each production change?",
  emergency: "Are emergency changes agreed by a second person and written up?",
  rollback: "Does each change have a tested way back, and is the rollback outcome recorded?",
  unauthorized: "Would you notice a production change someone made outside the process?",
};

export const CONTROL_ORDER: ControlKey[] = ["recorded", "authorized", "tested", "reviewed", "emergency", "rollback", "unauthorized"];

const COMMON_LIMITS = [
  "V19 governs the changes it is told about and the audit events it receives. A change made elsewhere is only seen if those audit logs are delivered to V19.",
  "Coverage is measured, not certified. Your auditor or assessor decides whether each control is designed and operating effectively.",
];

const CHANGE_REPORT = { label: "Change-management report", href: "/docs/audit-logs#change-report", text: "Every recorded production deployment for a period, with review, checks, bypasses and outcome, and a SHA-256 digest of the rows." };
const AUDIT_EXPORT = { label: "Audit log export and API", href: "/docs/audit-logs#siem", text: "CSV or NDJSON export, and a read-only API your SIEM can poll." };
const ACCESS_REVIEW = { label: "User access review", href: "/docs/audit-logs#access-review", text: "Every member with their role, when access was granted and their latest activity, with a keep, revoke or investigate suggestion." };

export const REGULATION_PAGES: RegulationPage[] = [
  {
    slug: "sox",
    framework: "sox",
    short: "SOX",
    title: "SOX IT general controls for change management",
    description: "How V19 records the evidence SOX auditors test for program change: authorization, testing, segregation of duties, emergency changes and changes made outside the process.",
    eyebrow: "SOX · IT general controls",
    lead: "For a US public company, every change to a system that feeds financial reporting is an IT general control your auditor will sample. V19 puts those changes through one approved path and hands the auditor the full population with the exceptions already listed.",
    appliesTo: "Companies whose internal control over financial reporting is assessed under Sarbanes-Oxley Section 404, and the systems in scope for that assessment.",
    asks: [
      { cite: "SOX Section 404", text: "Management assesses, and for larger filers the external auditor reports on, internal control over financial reporting." },
      { cite: "PCAOB AS 2201", text: "The auditor tests IT general controls, including program change, that support the automated controls and reports relied on." },
      { cite: "Common audit practice", text: "Auditors typically ask for the complete list of production changes in the period, then sample it for authorization, testing, segregation of duties and emergency handling." },
    ],
    referenceNote: "PC-1 to PC-7 are V19's own labels for the program-change controls auditors usually test. SOX and the PCAOB standards do not number these controls; map them to your own control matrix.",
    limits: [
      ...COMMON_LIMITS,
      "Which systems are in scope for SOX is your decision with your auditor. V19 does not decide scope.",
    ],
    alsoHelps: [CHANGE_REPORT, ACCESS_REVIEW, AUDIT_EXPORT],
    sources: [
      { label: "PCAOB AS 2201", href: "https://pcaobus.org/oversight/standards/auditing-standards/details/AS2201" },
      { label: "SEC, Sarbanes-Oxley Act of 2002", href: "https://www.sec.gov/about/laws/soa2002.pdf" },
    ],
  },
  {
    slug: "pci-dss",
    framework: "pci",
    short: "PCI DSS",
    title: "PCI DSS v4.0.1 requirement 6.5 change control",
    description: "How V19 records evidence for PCI DSS v4.0.1 requirement 6.5.1 (change procedures) and 6.5.4 (separation of duties) for changes to systems in your cardholder data environment.",
    eyebrow: "PCI DSS v4.0.1 · Requirement 6.5",
    lead: "Requirement 6.5.1 expects every production change to carry a reason, a security impact, an approval, testing and a way back. V19 enforces those steps for deployments and non-code changes, and records which changes met them.",
    appliesTo: "Merchants and service providers that store, process or transmit cardholder data, for the system components in or connected to the cardholder data environment.",
    asks: [
      { cite: "6.5.1", text: "Changes to production system components follow established procedures that include the reason and description, the security impact, documented approval by authorized parties, testing, and procedures to address failures and return to a secure state." },
      { cite: "6.5.4", text: "Roles and functions are separated between production and pre-production so that only reviewed and approved changes are deployed." },
      { cite: "6.5.3", text: "Pre-production environments are separated from production. This is part of your environment design; V19 keeps each environment's rules separate but does not build the network separation." },
    ],
    referenceNote: "References are PCI DSS v4.0.1 requirement numbers, which are unchanged from v4.0 for requirement 6.5.",
    limits: [
      ...COMMON_LIMITS,
      "V19 is not designed to store cardholder data. Keep card numbers out of tickets, change descriptions and release notes.",
      "Your QSA validates compliance. V19 is not a PCI-validated service provider and does not appear on any PCI listing.",
    ],
    alsoHelps: [CHANGE_REPORT, AUDIT_EXPORT],
    sources: [
      { label: "PCI SSC document library (PCI DSS v4.0.1)", href: "https://www.pcisecuritystandards.org/document_library/" },
    ],
  },
  {
    slug: "hipaa",
    framework: "hipaa",
    short: "HIPAA",
    title: "HIPAA Security Rule evidence for system changes",
    description: "How V19 records change and activity evidence for the HIPAA Security Rule (45 CFR 164.308 and 164.312) on the systems that hold ePHI, without storing any PHI itself.",
    eyebrow: "HIPAA Security Rule · 45 CFR Part 164",
    lead: "The Security Rule has no single change-management clause, but audit controls, activity review, evaluation and contingency planning all touch how you change systems that hold ePHI. V19 records those changes so you can show who changed what, who agreed and what was done about changes nobody explained.",
    appliesTo: "Covered entities and business associates, for the information systems that create, receive, maintain or transmit electronic protected health information (ePHI).",
    asks: [
      { cite: "164.312(b)", text: "Audit controls: mechanisms that record and examine activity in systems that contain or use ePHI." },
      { cite: "164.308(a)(1)(ii)(D)", text: "Information system activity review: regularly review records such as audit logs and access reports." },
      { cite: "164.308(a)(8)", text: "Evaluation: periodic technical and nontechnical evaluation, including in response to environmental or operational changes." },
      { cite: "164.308(a)(7)", text: "Contingency plan: procedures to respond to emergencies and restore systems." },
    ],
    referenceNote: "The mapping of each change control to a Security Rule section is V19's reading. The rule is risk-based and does not prescribe change-management steps, so confirm the mapping with your compliance team.",
    limits: [
      ...COMMON_LIMITS,
      "V19 is built for deployment records, not patient data. It is not designed to store PHI, and Vision XIX Labs does not sign business associate agreements (BAAs). Keep PHI out of prompts, tickets, release notes and connected repositories.",
    ],
    alsoHelps: [AUDIT_EXPORT, ACCESS_REVIEW],
    sources: [
      { label: "eCFR, 45 CFR Part 164 Subpart C", href: "https://www.ecfr.gov/current/title-45/subtitle-A/subchapter-C/part-164/subpart-C" },
      { label: "HHS, Security Rule overview", href: "https://www.hhs.gov/hipaa/for-professionals/security/index.html" },
    ],
  },
  {
    slug: "dora",
    framework: "dora",
    short: "DORA",
    title: "EU DORA ICT change management (Article 17)",
    description: "How V19 records evidence for ICT change management under DORA, Commission Delegated Regulation (EU) 2024/1774 Article 17: independence of approval, testing, documentation, fall-back and emergency changes.",
    eyebrow: "EU DORA · Delegated Regulation (EU) 2024/1774, Art. 17",
    lead: "Since 17 January 2025, EU financial entities must run ICT change management with independent approval, controlled testing, documented changes, fall-back procedures and safeguarded emergency changes. V19 enforces those steps on every production change it governs and shows the coverage per element.",
    appliesTo: "Financial entities within scope of Regulation (EU) 2022/2554 (DORA), such as banks, investment firms, payment and e-money institutions, insurers and crypto-asset service providers. Entities under the simplified framework follow Article 28 of the same delegated regulation instead.",
    asks: [
      { cite: "Art. 17(1)(b)", text: "Mechanisms that keep the functions approving a change independent from those requesting and implementing it." },
      { cite: "Art. 17(1)(c)", text: "Clear roles so changes are specified, planned, tested and finalised in a controlled manner, with quality assurance." },
      { cite: "Art. 17(1)(d)", text: "Documentation and communication of each change: purpose, scope, timeline and expected outcome." },
      { cite: "Art. 17(1)(e)", text: "Fall-back procedures, including aborting a change or recovering from one that failed." },
      { cite: "Art. 17(1)(f) and (g)", text: "Safeguarded emergency changes, documented, re-evaluated and approved after they are made." },
    ],
    referenceNote: "References are to Article 17(1) of Commission Delegated Regulation (EU) 2024/1774. Points (a) and (h), checking security requirements and the impact on existing security measures, depend on your own review and are not measured by V19.",
    limits: [
      ...COMMON_LIMITS,
      "V19 is itself an ICT third-party service provider to you. Include it in your register of information and third-party risk assessment as you would any other provider.",
    ],
    alsoHelps: [CHANGE_REPORT, AUDIT_EXPORT],
    sources: [
      { label: "EUR-Lex, Delegated Regulation (EU) 2024/1774", href: "https://eur-lex.europa.eu/eli/reg_del/2024/1774/oj" },
      { label: "EUR-Lex, Regulation (EU) 2022/2554 (DORA)", href: "https://eur-lex.europa.eu/eli/reg/2022/2554/oj" },
    ],
  },
  {
    slug: "soc-2",
    framework: "soc2",
    short: "SOC 2",
    title: "SOC 2 CC8.1 change management evidence",
    description: "How V19 produces the change population and exceptions your SOC 2 auditor tests for CC8.1. V19 helps you collect evidence for your own audit; V19 itself does not hold a SOC 2 report.",
    eyebrow: "SOC 2 · Trust Services Criteria CC8.1",
    lead: "For CC8.1 your auditor asks for every change in the period and samples it for authorization, testing, approval and implementation. V19 gives you that population in one file, with each missing piece of evidence listed as an exception rather than hidden.",
    appliesTo: "Service organizations that undergo a SOC 2 examination covering the Security criteria, for the systems in the report's scope.",
    asks: [
      { cite: "CC8.1", text: "The entity authorizes, designs, develops or acquires, configures, documents, tests, approves and implements changes to infrastructure, data, software and procedures to meet its objectives." },
      { cite: "Type II examinations", text: "The auditor tests that the control operated throughout the period, which usually means sampling from the complete list of changes." },
    ],
    referenceNote: "Every row maps to CC8.1, which covers the whole change lifecycle. The split into seven controls is how V19 measures it, not part of the criteria.",
    limits: [
      ...COMMON_LIMITS,
      "This is about your SOC 2 audit. V19 itself has not been audited: Vision XIX Labs holds no SOC 2 report and publishes a self-assessment against the criteria, with its gaps, on the trust page.",
    ],
    alsoHelps: [CHANGE_REPORT, ACCESS_REVIEW, AUDIT_EXPORT],
    sources: [
      { label: "AICPA, Trust Services Criteria", href: "https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022" },
    ],
  },
  {
    slug: "iso-27001",
    framework: "iso27001",
    short: "ISO 27001",
    title: "ISO/IEC 27001:2022 change management evidence (A.8.32)",
    description: "How V19 records evidence for ISO/IEC 27001:2022 Annex A control 8.32, change management, for your own certification audit. V19 itself holds no ISO 27001 certificate.",
    eyebrow: "ISO/IEC 27001:2022 · Annex A control 8.32",
    lead: "Control 8.32 asks that changes to information systems follow change management procedures. Your certification auditor will want to see those procedures operating: changes recorded, approved, tested, reviewed and reversible. V19 enforces those steps on every production change it governs and keeps the records in one place.",
    appliesTo: "Organizations that run an information security management system (ISMS) certified, or seeking certification, against ISO/IEC 27001:2022, for the systems inside the ISMS scope where control 8.32 is included in the Statement of Applicability.",
    asks: [
      { cite: "A.8.32", text: "Change management: changes to information processing facilities and information systems are subject to change management procedures." },
      { cite: "A.8.15", text: "Logging: logs that record activities, exceptions and other relevant events are produced, kept, protected and analysed." },
      { cite: "A.5.3", text: "Segregation of duties: conflicting duties and areas of responsibility are separated." },
      { cite: "ISO/IEC 27002:2022, 8.32", text: "The guidance lists what change procedures usually cover, such as planning and impact assessment, authorization, testing, communication, fall-back and emergency changes." },
    ],
    referenceNote: "Every row maps to A.8.32, which covers the whole change lifecycle. The split into seven controls follows the ISO/IEC 27002 guidance and is how V19 measures it, not wording from the standard. ISO texts are copyrighted, so the lines above are paraphrased; read the standard itself for the exact control.",
    limits: [
      ...COMMON_LIMITS,
      "This is about your ISO 27001 certification. Vision XIX Labs is not ISO 27001 certified. It publishes a self-assessment of its own controls, with the gaps, on the trust page.",
      "Changes to the ISMS itself (clause 6.3, planning of changes) are management decisions outside deployments. V19 does not record them.",
    ],
    alsoHelps: [CHANGE_REPORT, ACCESS_REVIEW, AUDIT_EXPORT],
    sources: [
      { label: "ISO, ISO/IEC 27001:2022", href: "https://www.iso.org/standard/27001" },
      { label: "ISO, ISO/IEC 27002:2022", href: "https://www.iso.org/standard/75652.html" },
    ],
  },
  {
    slug: "hitrust",
    framework: "hitrust",
    short: "HITRUST",
    title: "HITRUST CSF change control and audit logging evidence",
    description: "How V19 records evidence for HITRUST CSF change control procedures (10.k) and audit logging (09.aa) for your own HITRUST assessment. V19 itself holds no HITRUST certification.",
    eyebrow: "HITRUST CSF · Controls 10.k and 09.aa",
    lead: "In a HITRUST assessment, change control (10.k) asks for formal procedures to control changes, and audit logging (09.aa) asks for records of activity that are kept and reviewed. V19 enforces the change steps on every production change it governs and records changes nobody explained, so your assessor sees evidence rather than a policy document alone.",
    appliesTo: "Organizations undergoing a HITRUST e1, i1 or r2 assessment, often healthcare providers, payers and their vendors, for the systems in the assessment's scope.",
    asks: [
      { cite: "10.k", text: "Change control procedures: changes are controlled through formal procedures, including documentation, authorization, testing and approval before implementation." },
      { cite: "09.aa", text: "Audit logging: audit logs that record user activities, exceptions and security events are produced and kept to support investigations and monitoring." },
    ],
    referenceNote: "References are HITRUST CSF control identifiers. Which requirement statements apply to you depends on your assessment type and scoping factors, so the exact statements your assessor tests may differ. Confirm the mapping with your assessor.",
    limits: [
      ...COMMON_LIMITS,
      "This is about your HITRUST assessment. Vision XIX Labs holds no HITRUST certification and is not an inheritance provider in the HITRUST portal.",
      "V19 is built for deployment records, not patient data. It is not designed to store PHI, and Vision XIX Labs does not sign business associate agreements (BAAs).",
    ],
    alsoHelps: [CHANGE_REPORT, AUDIT_EXPORT, ACCESS_REVIEW],
    sources: [
      { label: "HITRUST Alliance, HITRUST CSF", href: "https://hitrustalliance.net/hitrust-framework" },
    ],
  },
  {
    slug: "nist-800-53",
    framework: "nist80053",
    short: "NIST 800-53",
    title: "NIST SP 800-53 configuration change control evidence",
    description: "How V19 records evidence for NIST SP 800-53 Rev. 5 configuration change control (CM-3), separation of duties (AC-5) and system recovery (CP-10) for your own assessment. V19 itself holds no FedRAMP authorization.",
    eyebrow: "NIST SP 800-53 Rev. 5 · CM-3, AC-5 and CP-10",
    lead: "NIST SP 800-53 CM-3 asks you to review, approve and document changes to your systems, keep records of them and check for changes nobody approved. V19 enforces those steps on every production change it governs and records changes made around it, so your assessor sees evidence rather than a policy document alone.",
    appliesTo: "Federal information systems, cloud services pursuing FedRAMP authorization, and organizations that adopt NIST SP 800-53 baselines, for the systems in the assessment's scope.",
    asks: [
      { cite: "CM-3b, c, e", text: "Configuration change control: review proposed changes and approve or disapprove them, document the decisions, and keep records of the changes." },
      { cite: "CM-3(2)", text: "Testing, validation and documentation: test and validate changes before putting them into the system." },
      { cite: "CM-3(7)", text: "Review system changes: check for changes that were not authorized and find out what happened." },
      { cite: "AC-5", text: "Separation of duties: split duties so one person cannot make and approve the same change alone." },
      { cite: "CP-10", text: "System recovery and reconstitution: be able to return the system to a known good state." },
    ],
    referenceNote: "References are NIST SP 800-53 Rev. 5 control identifiers, paraphrased. CM-3 has no separate emergency-change clause; V19 maps emergency changes to the documentation of change decisions in CM-3c. That mapping is ours. Which controls and enhancements apply depends on your baseline, so confirm the mapping with your assessor.",
    limits: [
      ...COMMON_LIMITS,
      "This is about your own assessment. Vision XIX Labs holds no FedRAMP authorization, and the hosted V19 service is not FedRAMP authorized or listed on the FedRAMP Marketplace.",
      "Your system security plan, baseline selection and control implementation statements stay your responsibility.",
    ],
    alsoHelps: [CHANGE_REPORT, AUDIT_EXPORT, ACCESS_REVIEW],
    sources: [
      { label: "NIST, SP 800-53 Rev. 5", href: "https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final" },
      { label: "FedRAMP", href: "https://www.fedramp.gov" },
    ],
  },
];

export function regulationPage(slug: string): RegulationPage | undefined {
  return REGULATION_PAGES.find((p) => p.slug === slug);
}

/** The control table for one page, references taken from the regulator pack. */
export function regulationControlRows(page: RegulationPage) {
  return CONTROL_ORDER.map((key) => ({
    key,
    name: CONTROL_FEATURES[key].name,
    reference: REGULATOR_CONTROLS[key].refs[page.framework] ?? "",
    v19: CONTROL_FEATURES[key].v19,
    evidence: REGULATOR_CONTROLS[key].evidence,
  }));
}
