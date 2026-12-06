/**
 * One table that maps the seven change controls V19 measures to every framework the regulator
 * evidence pack supports. Built only from REGULATOR_CONTROLS (lib/compliance/regulatorPack.ts) and
 * CONTROL_FEATURES (lib/marketing/regulationPages.ts), so the crosswalk page, its CSV, the
 * per-regulation pages and the pack an auditor downloads always agree.
 *
 * The mapping is V19's reading of each framework, for the customer's auditor to confirm. It never
 * says a control is met or that anyone is compliant.
 */
import { REGULATOR_CONTROLS, REGULATOR_FRAMEWORKS, type RegulatorFramework } from "@/lib/compliance/regulatorFrameworks";
import { CONTROL_FEATURES, CONTROL_ORDER, REGULATION_PAGES } from "./regulationPages";

export const CROSSWALK_LAST_REVIEWED = "2026-12-06";

export const CROSSWALK_FRAMEWORKS: ReadonlyArray<{ id: RegulatorFramework; short: string; name: string; href?: string }> = REGULATOR_FRAMEWORKS.map((id) => {
  const page = REGULATION_PAGES.find((p) => p.framework === id);
  const short = { dora: "DORA", sox: "SOX", soc2: "SOC 2", pci: "PCI DSS", iso27001: "ISO 27001", hipaa: "HIPAA", hitrust: "HITRUST", nist80053: "NIST 800-53" }[id];
  const name = {
    dora: "EU DORA, Delegated Regulation (EU) 2024/1774 Article 17",
    sox: "SOX IT general controls, program change (V19 labels PC-1 to PC-7)",
    soc2: "SOC 2 Trust Services Criteria CC8.1",
    pci: "PCI DSS v4.0.1 requirement 6.5",
    iso27001: "ISO/IEC 27001:2022 Annex A 8.32",
    hipaa: "HIPAA Security Rule, 45 CFR 164.308 and 164.312",
    hitrust: "HITRUST CSF 10.k and 09.aa",
    nist80053: "NIST SP 800-53 Rev. 5 CM-3, AC-5 and CP-10",
  }[id];
  return { id, short, name, href: page ? `/change-safety/${page.slug}` : undefined };
});

export interface CrosswalkRow {
  key: (typeof CONTROL_ORDER)[number];
  control: string;
  requirement: string;
  howV19: string;
  evidence: string;
  refs: Record<RegulatorFramework, string>;
}

export function crosswalkRows(): CrosswalkRow[] {
  return CONTROL_ORDER.map((key) => {
    const c = REGULATOR_CONTROLS[key];
    const refs = Object.fromEntries(REGULATOR_FRAMEWORKS.map((f) => [f, c.refs[f] ?? ""])) as Record<RegulatorFramework, string>;
    return { key, control: CONTROL_FEATURES[key].name, requirement: c.requirement, howV19: CONTROL_FEATURES[key].v19, evidence: c.evidence, refs };
  });
}

function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function crosswalkCsv(): string {
  const header = ["Control", "Requirement", "How V19 enforces or records it", "Evidence in the regulator pack", ...CROSSWALK_FRAMEWORKS.map((f) => f.name), "Basis"];
  const rows = crosswalkRows().map((r) =>
    [r.control, r.requirement, r.howV19, r.evidence, ...CROSSWALK_FRAMEWORKS.map((f) => r.refs[f.id]), `V19 mapping reviewed ${CROSSWALK_LAST_REVIEWED}; for your auditor to confirm. Not a statement of compliance.`].map(cell).join(","),
  );
  return [header.map(cell).join(","), ...rows].join("\r\n") + "\r\n";
}
