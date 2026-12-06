/**
 * Regulator evidence pack (pure). Maps the change population V19 recorded to the change-management
 * controls a regulator or auditor tests: DORA (Commission Delegated Regulation (EU) 2024/1774,
 * Article 17), SOX IT general controls for program change, SOC 2 CC8.1, PCI DSS v4.0.1 6.5.1 and 6.5.4 and
 * ISO/IEC 27001:2022 A.8.32. For each control it lists the measured coverage and the exact rows that
 * are exceptions. It reports recorded facts only: it never says a control "passed", and the
 * framework mapping is V19's reading, for the customer's auditor to confirm.
 *
 * Deterministic: the same records give the same digest (sorted rows, stable keys).
 */
import { createHash } from "node:crypto";
import type { ChangeReport } from "./changeReport";

export const REGULATOR_FRAMEWORKS = ["dora", "sox", "soc2", "pci", "iso27001", "hipaa", "hitrust", "nist80053"] as const;
export type RegulatorFramework = (typeof REGULATOR_FRAMEWORKS)[number];

const FRAMEWORK_NAMES: Record<RegulatorFramework, string> = {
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

export interface GovernedChangeRow { id: string; date: string; environment: string; production: boolean; kind: string; target: string; risk: string; status: string; emergency: boolean; approved: boolean; changeTicket: string | null; hasRollbackPlan: boolean; requestedBy: string }
/** An AI agent's request through the agent gateway that acted on production (it reported an outcome, or was approved). */
export interface AgentRequestRow { id: string; date: string; agentName: string; actionKind: string; target: string; status: string; policyDecision: string; decidedBy: string | null; outcome: string | null }
export interface ObservedChangeRow { id: string; date: string; environment: string; actor: string; action: string; resource: string; explained: boolean; acknowledgedBy: string | null }

export interface RegulatorControl { key: ControlKey; reference: string; requirement: string; evidence: string; covered: number; population: number; percent: number | null; exceptions: string[] }
export interface RegulatorPack {
  kind: "v19.regulator_pack"; version: 1; framework: RegulatorFramework; frameworkName: string; organizationId: string;
  from: string; to: string; generatedAt: string;
  population: { deployments: number; productionDeployments: number; governedChanges: number; productionGovernedChanges: number; observedChanges: number; unexplainedChanges: number };
  controls: RegulatorControl[];
  governedChanges: GovernedChangeRow[]; observedChanges: ObservedChangeRow[]; agentRequests: AgentRequestRow[];
  changeReportDigest: string; truncated: boolean; digest: string;
  disclaimer: string;
}

const APPLIED = new Set(["applied", "verified", "halted", "rolled_back"]);

function control(key: ControlKey, framework: RegulatorFramework, covered: number, population: number, exceptions: string[]): RegulatorControl {
  const c = REGULATOR_CONTROLS[key];
  return { key, reference: c.refs[framework] ?? "", requirement: c.requirement, evidence: c.evidence, covered, population, percent: population ? Math.round((covered / population) * 10_000) / 100 : null, exceptions: [...exceptions].sort() };
}

export function buildRegulatorPack(input: {
  framework: RegulatorFramework; report: ChangeReport; approvedExecutionIds: ReadonlySet<string>;
  governedChanges: readonly GovernedChangeRow[]; observedChanges: readonly ObservedChangeRow[]; generatedAt: Date; truncated?: boolean;
  agentRequests?: readonly AgentRequestRow[];
}): RegulatorPack {
  const f = input.framework;
  const prodDeploys = input.report.rows.filter((r) => r.production);
  const governed = [...input.governedChanges].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const prodGoverned = governed.filter((g) => g.production && (APPLIED.has(g.status) || g.status === "allowed"));
  const observed = [...input.observedChanges].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const unexplained = observed.filter((o) => !o.explained);
  // AI-agent actions on production are changes too: recorded, and authorized by a person or by policy.
  const agents = [...(input.agentRequests ?? [])].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  // Releases let through while V19 was unreachable (outage fallback) acted too: they are emergency changes,
  // authorized and reviewed only once an owner or admin reviewed them afterwards.
  const outageEmergencies = agents.filter((a) => a.policyDecision === "outage_fallback");
  const agentActed = agents.filter((a) => a.outcome !== null || a.status === "approved" || a.policyDecision === "outage_fallback");
  const agentUnauthorized = agentActed.filter((a) => a.policyDecision !== "allow" && !a.decidedBy).map((a) => `agent:${a.id}`);
  const agentUnreviewed = agentActed.filter((a) => !a.decidedBy).map((a) => `agent:${a.id}`);
  // A production governed change is reviewed when someone other than its requester approved it.
  const governedUnreviewed = prodGoverned.filter((g) => !g.approved && !g.emergency).map((g) => `change:${g.id}`);

  const has = (r: (typeof prodDeploys)[number], x: string) => r.exceptions.includes(x as never);
  const notAuthorized = [
    ...prodDeploys.filter((r) => r.branchPolicy !== "enforced" && !input.approvedExecutionIds.has(r.id) && !(r.emergencyBypass && r.bypassApprovedBy)).map((r) => `deployment:${r.id}`),
    // A governed change reached "allowed" only by passing its gates (window, ticket, approval rule);
    // an emergency one is authorized only with the second person's agreement.
    ...prodGoverned.filter((g) => g.emergency && !g.approved).map((g) => `change:${g.id}`),
  ];
  const untested = prodDeploys.filter((r) => r.checks === "failed" || r.checks === "missing").map((r) => `deployment:${r.id}`);
  const unreviewed = prodDeploys.filter((r) => has(r, "no_review_evidence") && !input.approvedExecutionIds.has(r.id)).map((r) => `deployment:${r.id}`);
  const emergencies = [...prodDeploys.filter((r) => r.emergencyBypass), ...prodGoverned.filter((g) => g.emergency), ...outageEmergencies];
  const undocumentedEmergencies = [
    ...prodDeploys.filter((r) => r.emergencyBypass && !r.bypassApprovedBy).map((r) => `deployment:${r.id}`),
    ...prodGoverned.filter((g) => g.emergency && !g.approved).map((g) => `change:${g.id}`),
    ...outageEmergencies.filter((a) => a.status !== "emergency_reviewed" || !a.decidedBy).map((a) => `agent:${a.id}`),
  ];
  const failedDeploys = prodDeploys.filter((r) => has(r, "deployment_failed"));
  const noWayBack = [
    ...prodGoverned.filter((g) => !g.hasRollbackPlan).map((g) => `change:${g.id}`),
    ...failedDeploys.filter((r) => r.rollback !== "succeeded").map((r) => `deployment:${r.id}`),
  ];
  const unhandled = unexplained.filter((o) => !o.acknowledgedBy).map((o) => `observed:${o.id}`);

  const recordedPopulation = prodDeploys.length + prodGoverned.length + agentActed.length + unexplained.length;
  const authorizedPopulation = prodDeploys.length + prodGoverned.length + agentActed.length;
  const reviewedPopulation = prodDeploys.length + prodGoverned.length + agentActed.length;
  const allUnreviewed = [...unreviewed, ...governedUnreviewed, ...agentUnreviewed];
  const allUnauthorized = [...notAuthorized, ...agentUnauthorized];
  const controls = [
    control("recorded", f, prodDeploys.length + prodGoverned.length + agentActed.length, recordedPopulation, unexplained.map((o) => `observed:${o.id}`)),
    control("authorized", f, authorizedPopulation - allUnauthorized.length, authorizedPopulation, allUnauthorized),
    control("tested", f, prodDeploys.length - untested.length, prodDeploys.length, untested),
    control("reviewed", f, reviewedPopulation - allUnreviewed.length, reviewedPopulation, allUnreviewed),
    control("emergency", f, emergencies.length - undocumentedEmergencies.length, emergencies.length, undocumentedEmergencies),
    control("rollback", f, prodGoverned.length + failedDeploys.length - noWayBack.length, prodGoverned.length + failedDeploys.length, noWayBack),
    control("unauthorized", f, unexplained.length - unhandled.length, unexplained.length, unhandled),
  ];
  const body = { framework: f, report: input.report.digest, controls, governed, observed, agents };
  const digest = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  return {
    kind: "v19.regulator_pack", version: 1, framework: f, frameworkName: FRAMEWORK_NAMES[f], organizationId: input.report.organizationId,
    from: input.report.from, to: input.report.to, generatedAt: input.generatedAt.toISOString(),
    population: { deployments: input.report.rows.length, productionDeployments: prodDeploys.length, governedChanges: governed.length, productionGovernedChanges: prodGoverned.length, observedChanges: observed.length, unexplainedChanges: unexplained.length },
    controls, governedChanges: governed, observedChanges: observed, agentRequests: agents,
    changeReportDigest: input.report.digest, truncated: input.report.truncated || Boolean(input.truncated), digest,
    disclaimer: "Recorded facts from V19, mapped to the framework by V19. Coverage is measured, not certified; your auditor decides whether each control is effective. Changes made outside V19 appear only when audit logs were delivered to /api/v1/changes/observed.",
  };
}

export function isRegulatorFramework(s: string | null): s is RegulatorFramework {
  return !!s && (REGULATOR_FRAMEWORKS as readonly string[]).includes(s);
}

/** CSV of the controls (one row each, exceptions space-separated); formula-like cells are neutralised. */
export function regulatorPackCsv(p: RegulatorPack): string {
  const cell = (v: unknown) => {
    let s = Array.isArray(v) ? v.join(" ") : v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const cols: (keyof RegulatorControl)[] = ["key", "reference", "requirement", "covered", "population", "percent", "exceptions", "evidence"];
  return [`# ${p.frameworkName}, ${p.from.slice(0, 10)} to ${p.to.slice(0, 10)}`, cols.join(","), ...p.controls.map((c) => cols.map((k) => cell(c[k])).join(",")), `# ${p.disclaimer}`, `# sha256: ${p.digest}`].join("\n") + "\n";
}
