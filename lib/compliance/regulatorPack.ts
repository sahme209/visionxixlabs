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

import { FRAMEWORK_NAMES, REGULATOR_CONTROLS, REGULATOR_FRAMEWORKS, type ControlKey, type RegulatorFramework } from "./regulatorFrameworks";

export { FRAMEWORK_NAMES, REGULATOR_CONTROLS, REGULATOR_FRAMEWORKS, type ControlKey, type RegulatorFramework } from "./regulatorFrameworks";

export interface GovernedChangeRow { id: string; date: string; environment: string; production: boolean; kind: string; target: string; risk: string; status: string; emergency: boolean; approved: boolean; changeTicket: string | null; hasRollbackPlan: boolean; requestedBy: string }
/** An AI agent's request through the agent gateway that acted on production (it reported an outcome, or was approved). */
export interface AgentRequestRow { id: string; date: string; agentName: string; actionKind: string; target: string; status: string; policyDecision: string; decidedBy: string | null; outcome: string | null }
export interface ObservedChangeRow { id: string; date: string; environment: string; actor: string; action: string; resource: string; explained: boolean; acknowledgedBy: string | null }

/** One production guard decision in the period (round 7): a release checked, let out as a stated fix, or held. */
export interface GuardDecisionRow { id: string; date: string; environment: string; repository: string; commit: string; outcome: "passed" | "fix_forward" | "held"; reason: string | null; refusal: string | null; by: string }
/**
 * The production guard's record for the period. It informs the controls rather than adding one:
 * "proven in a lower environment first" is testing evidence, a stated fix is a documented emergency.
 * unchecked = production deployments (not rollbacks or emergency bypasses) to an environment the guard was
 * deciding for, with no check recorded for that environment, repository and commit.
 */
export interface RegulatorGuardSection { statement: string; checks: number; passed: number; fixForward: number; held: number; guardedEnvironments: string[]; unchecked: string[]; decisions: GuardDecisionRow[] }

export interface RegulatorControl { key: ControlKey; reference: string; requirement: string; evidence: string; covered: number; population: number; percent: number | null; exceptions: string[] }
export interface RegulatorPack {
  kind: "v19.regulator_pack"; version: 1; framework: RegulatorFramework; frameworkName: string; organizationId: string;
  from: string; to: string; generatedAt: string;
  population: { deployments: number; productionDeployments: number; governedChanges: number; productionGovernedChanges: number; observedChanges: number; unexplainedChanges: number };
  controls: RegulatorControl[];
  governedChanges: GovernedChangeRow[]; observedChanges: ObservedChangeRow[]; agentRequests: AgentRequestRow[];
  productionGuard: RegulatorGuardSection;
  changeReportDigest: string; truncated: boolean; digest: string;
  disclaimer: string;
}

const GUARD_STATEMENT = "Where the production guard is on, each production release was checked before it went out: it is watched, the same commit ran in a lower environment first (testing evidence), production was healthy or the release was stated as a fix (emergency evidence), and someone was on call. Held releases did not go out.";
/** A guard check is recorded in the same request, just before its deployment. */
const GUARD_MATCH_SLACK_MS = 60_000;
const COMMIT = /^[0-9a-f]{7,64}$/i;

/** Reads one audit row as a guard decision; anything else (another gate's refusal, a malformed detail) is null. */
export function regulatorGuardDecision(row: { id: string; kind: string; at: string; detail: unknown; environment: string; by: string | null }): GuardDecisionRow | null {
  const d = row.detail && typeof row.detail === "object" && !Array.isArray(row.detail) ? (row.detail as Record<string, unknown>) : null;
  if (!d || typeof d.commitSha !== "string" || !COMMIT.test(d.commitSha) || typeof d.repositoryFullName !== "string" || !d.repositoryFullName) return null;
  const base = { id: row.id, date: row.at, environment: row.environment, repository: d.repositoryFullName, commit: d.commitSha.toLowerCase(), by: row.by ?? "" };
  if (row.kind === "guard.release_checked") {
    const fix = d.decision === "fix_forward";
    return { ...base, outcome: fix ? "fix_forward" : "passed", reason: fix && typeof d.reason === "string" ? d.reason.slice(0, 500) : null, refusal: null };
  }
  if (row.kind === "release.gate_refused" && typeof d.reason === "string" && d.reason.startsWith("guard_")) return { ...base, outcome: "held", reason: null, refusal: d.reason };
  return null;
}

function guardSection(prodDeploys: readonly ChangeReport["rows"][number][], decisions: readonly GuardDecisionRow[], rollbacks: ReadonlySet<string>): RegulatorGuardSection {
  const sorted = [...decisions].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  // The guard decides for an environment from its first recorded decision in the period.
  const since = new Map<string, number>();
  for (const x of sorted) if (!since.has(x.environment)) since.set(x.environment, Date.parse(x.date));
  const letOut = sorted.filter((x) => x.outcome !== "held");
  const unchecked = prodDeploys.filter((r) => {
    const from = since.get(r.environment);
    if (from === undefined || r.emergencyBypass || rollbacks.has(r.id)) return false;
    const t = Date.parse(r.date);
    if (t + GUARD_MATCH_SLACK_MS < from) return false;
    return !letOut.some((x) => x.environment === r.environment && x.repository.toLowerCase() === r.repository.toLowerCase() && x.commit.toLowerCase() === r.commit.toLowerCase() && Date.parse(x.date) <= t + GUARD_MATCH_SLACK_MS);
  }).map((r) => `deployment:${r.id}`).sort();
  return {
    statement: GUARD_STATEMENT, checks: sorted.length,
    passed: sorted.filter((x) => x.outcome === "passed").length, fixForward: sorted.filter((x) => x.outcome === "fix_forward").length, held: sorted.filter((x) => x.outcome === "held").length,
    guardedEnvironments: [...since.keys()].sort(), unchecked, decisions: sorted,
  };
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
  /** Production guard decisions in the period, and which deployments were rollbacks (never guarded). */
  guardDecisions?: readonly GuardDecisionRow[]; rollbackExecutionIds?: ReadonlySet<string>;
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
  const productionGuard = guardSection(prodDeploys, input.guardDecisions ?? [], input.rollbackExecutionIds ?? new Set());
  const body = { framework: f, report: input.report.digest, controls, governed, observed, agents, guard: productionGuard };
  const digest = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  return {
    kind: "v19.regulator_pack", version: 1, framework: f, frameworkName: FRAMEWORK_NAMES[f], organizationId: input.report.organizationId,
    from: input.report.from, to: input.report.to, generatedAt: input.generatedAt.toISOString(),
    population: { deployments: input.report.rows.length, productionDeployments: prodDeploys.length, governedChanges: governed.length, productionGovernedChanges: prodGoverned.length, observedChanges: observed.length, unexplainedChanges: unexplained.length },
    controls, governedChanges: governed, observedChanges: observed, agentRequests: agents, productionGuard,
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
  return [`# ${p.frameworkName}, ${p.from.slice(0, 10)} to ${p.to.slice(0, 10)}`, cols.join(","), ...p.controls.map((c) => cols.map((k) => cell(c[k])).join(",")), ...guardCsvLines(p.productionGuard), `# ${p.disclaimer}`, `# sha256: ${p.digest}`].join("\n") + "\n";
}

/** The guard's summary as comment lines (the decisions themselves are in the JSON). */
function guardCsvLines(g: RegulatorGuardSection | undefined): string[] {
  if (!g || !g.checks) return [];
  const line = `# Production guard: ${g.checks} decision${g.checks === 1 ? "" : "s"} (${g.passed} passed, ${g.fixForward} stated fix${g.fixForward === 1 ? "" : "es"}, ${g.held} held) on ${g.guardedEnvironments.join(" ")}`;
  const gap = g.unchecked.length ? `# Production deployments with no guard check recorded: ${g.unchecked.join(" ")}` : "# Every production deployment to a guarded environment has a guard check recorded.";
  return [line.replace(/[\r\n]/g, " "), gap];
}
