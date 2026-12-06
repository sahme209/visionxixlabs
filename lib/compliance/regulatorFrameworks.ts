/**
 * The regulator frameworks V19 maps change controls to, and the seven controls with their per-framework
 * references. Pure tables with no Node imports, so public pages and client bundles (the Trust Center
 * profile, regulation pages) can read them. The regulator evidence pack builder re-exports them.
 */
export const REGULATOR_FRAMEWORKS = ["dora", "sox", "soc2", "pci", "iso27001", "hipaa", "hitrust", "nist80053"] as const;
export type RegulatorFramework = (typeof REGULATOR_FRAMEWORKS)[number];

export const FRAMEWORK_NAMES: Record<RegulatorFramework, string> = {
  dora: "DORA — ICT change management (Delegated Regulation (EU) 2024/1774, Art. 17)",
  sox: "SOX — IT general controls, program change management",
  soc2: "SOC 2 — CC8.1 change management",
  pci: "PCI DSS v4.0.1 — 6.5.1 change procedures and 6.5.4 separation of duties",
  iso27001: "ISO/IEC 27001:2022 — A.8.32 change management",
  hipaa: "HIPAA Security Rule — audit controls, activity review and change control for systems holding ePHI (45 CFR 164.308, 164.312)",
  hitrust: "HITRUST CSF — change control and audit logging (10.k, 09.aa)",
  nist80053: "NIST SP 800-53 Rev. 5 — CM-3 configuration change control, AC-5 separation of duties, CP-10 recovery",
};

export type ControlKey = "recorded" | "authorized" | "tested" | "reviewed" | "emergency" | "rollback" | "unauthorized";

export const REGULATOR_CONTROLS: Record<ControlKey, { requirement: string; refs: Partial<Record<RegulatorFramework, string>>; evidence: string }> = {
  recorded: { requirement: "Every production change is recorded with who, what, when and where.", refs: { dora: "Art. 17(1)(d)", sox: "PC-1", soc2: "CC8.1", pci: "6.5.1", iso27001: "A.8.32", hipaa: "164.312(b)", hitrust: "09.aa", nist80053: "CM-3e" }, evidence: "Deployment and governed-change records, each tied to an environment, a commit or content hash and the requesting person." },
  authorized: { requirement: "Changes are authorized before they reach production.", refs: { dora: "Art. 17(1)(b)", sox: "PC-2", soc2: "CC8.1", pci: "6.5.1", iso27001: "A.8.32", hipaa: "164.308(a)(4)", hitrust: "10.k", nist80053: "CM-3b" }, evidence: "Branch policy enforced at dispatch, approvals bound to the exact commit, change tickets, or a two-person emergency bypass." },
  tested: { requirement: "Changes are tested before production, and failures stop them.", refs: { dora: "Art. 17(1)(c)(iii)", sox: "PC-3", soc2: "CC8.1", pci: "6.5.1", iso27001: "A.8.32", hipaa: "164.308(a)(8)", hitrust: "10.k", nist80053: "CM-3(2)" }, evidence: "Blocking deployment checks reported by CI for the exact commit." },
  reviewed: { requirement: "Someone other than the author reviews or approves the change (segregation of duties).", refs: { dora: "Art. 17(1)(b)", sox: "PC-4", soc2: "CC8.1", pci: "6.5.4", iso27001: "A.8.32", hipaa: "164.308(a)(1)(ii)(D)", hitrust: "10.k", nist80053: "AC-5" }, evidence: "A linked pull request, or an approval by a person other than the deployer." },
  emergency: { requirement: "Emergency changes are documented and agreed by a second person.", refs: { dora: "Art. 17(1)(f)-(g)", sox: "PC-5", soc2: "CC8.1", pci: "6.5.1", iso27001: "A.8.32", hipaa: "164.312(b)", hitrust: "10.k", nist80053: "CM-3c" }, evidence: "Emergency bypasses with reason, the person who used it and the second owner or admin who agreed." },
  rollback: { requirement: "Changes have a way back (fallback or back-out procedure).", refs: { dora: "Art. 17(1)(e)", sox: "PC-6", soc2: "CC8.1", pci: "6.5.1", iso27001: "A.8.32", hipaa: "164.308(a)(7)", hitrust: "10.k", nist80053: "CP-10" }, evidence: "Recorded rollback plans for non-code changes; rollback outcome for failed deployments." },
  unauthorized: { requirement: "Changes made outside the process are detected and followed up.", refs: { dora: "Art. 17(1)", sox: "PC-7", soc2: "CC8.1", pci: "6.5.1", iso27001: "A.8.32", hipaa: "164.308(a)(1)(ii)(D)", hitrust: "09.aa", nist80053: "CM-3(7)" }, evidence: "Cloud and cluster audit-log changes that no V19 record explains, and whether someone acknowledged them." },
};
