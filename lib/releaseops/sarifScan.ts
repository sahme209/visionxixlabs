/**
 * SARIF security scan results (pure). CI sends the scanner's own SARIF 2.1.0 report instead of counts, and V19
 * reads every finding itself: severity from the rule's `security-severity` (CVSS) or the result's level, a stable
 * fingerprint per finding, and the check's limits applied by V19, not by the pipeline. With `newOnly`, the limits
 * apply only to findings that were not already in the last passing release of this check, so a team can stop new
 * debt on day one without first fixing every old finding. A finding can be allowed for a reason until a date; after
 * that date it counts again. No source code or snippet is kept: rule, severity, file, line and fingerprint only.
 */
import { createHash } from "node:crypto";
import { ALLOWED_FINDING_RE } from "./deploymentChecks";

export { ALLOWED_FINDING_RE };

export const SARIF_MAX_BYTES = 4 * 1024 * 1024;
export const SARIF_MAX_RESULTS = 5_000;
export const SARIF_KEPT_FINDINGS = 50;

export type SarifSeverity = "critical" | "high" | "medium" | "low" | "note";
export const SARIF_SEVERITIES: readonly SarifSeverity[] = ["critical", "high", "medium", "low", "note"];

export interface SarifFinding { tool: string; ruleId: string; severity: SarifSeverity; path: string | null; line: number | null; fingerprint: string; message: string }
export type SarifParse = { ok: true; tools: string[]; findings: SarifFinding[]; truncated: boolean } | { ok: false; error: "sarif_invalid"; detail: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 300): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** CVSS score as GitHub reads `security-severity`: 9.0+ critical, 7.0+ high, 4.0+ medium, above 0 low. */
export function severityFromScore(score: number): SarifSeverity {
  if (score >= 9) return "critical";
  if (score >= 7) return "high";
  if (score >= 4) return "medium";
  if (score > 0) return "low";
  return "note";
}
function severityFromLevel(level: unknown): SarifSeverity {
  if (level === "error") return "high";
  if (level === "warning") return "medium";
  if (level === "note") return "low";
  if (level === "none") return "note";
  return "medium"; // SARIF's default level is "warning".
}
function scoreOf(properties: unknown): number | null {
  const raw = isObj(properties) ? properties["security-severity"] : undefined;
  const n = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 10 ? n : null;
}

/** Same finding on a later commit = same fingerprint: the tool's own fingerprint when it gives one, never the line. */
export function findingFingerprint(tool: string, ruleId: string, path: string | null, toolFingerprint: string | null, message: string): string {
  const basis = toolFingerprint ? `${tool}\u0000${ruleId}\u0000fp\u0000${toolFingerprint}` : `${tool}\u0000${ruleId}\u0000${path ?? ""}\u0000${message.replace(/\s+/g, " ").replace(/\d+/g, "#")}`;
  return createHash("sha256").update(basis).digest("hex").slice(0, 16);
}

/** Reads a SARIF 2.1.0 log. Refuses anything that isn't one rather than guessing; caps the number of results read. */
export function parseSarif(input: unknown): SarifParse {
  if (!isObj(input)) return { ok: false, error: "sarif_invalid", detail: "not a JSON object" };
  if (input.version !== "2.1.0") return { ok: false, error: "sarif_invalid", detail: "version must be 2.1.0" };
  if (!Array.isArray(input.runs) || input.runs.length === 0) return { ok: false, error: "sarif_invalid", detail: "no runs" };
  const tools = new Set<string>();
  const findings: SarifFinding[] = [];
  let truncated = false;
  for (const run of input.runs) {
    if (!isObj(run)) return { ok: false, error: "sarif_invalid", detail: "a run is not an object" };
    const driver = isObj(run.tool) && isObj(run.tool.driver) ? run.tool.driver : null;
    const tool = str(driver?.name, 100);
    if (!tool) return { ok: false, error: "sarif_invalid", detail: "a run has no tool.driver.name" };
    tools.add(tool);
    const rules = new Map<string, Obj>();
    const ruleList = Array.isArray(driver?.rules) ? driver!.rules as unknown[] : [];
    ruleList.forEach((rule, i) => { if (isObj(rule)) { rules.set(`#${i}`, rule); const id = str(rule.id, 200); if (id) rules.set(id, rule); } });
    if (run.results !== undefined && !Array.isArray(run.results)) return { ok: false, error: "sarif_invalid", detail: "results is not a list" };
    for (const result of (run.results ?? []) as unknown[]) {
      if (!isObj(result)) continue;
      if (result.kind !== undefined && result.kind !== "fail") continue; // pass, open, review, notApplicable, informational are not findings
      if (Array.isArray(result.suppressions) && result.suppressions.some((s) => isObj(s) && (s.status === undefined || s.status === "accepted"))) continue;
      if (findings.length >= SARIF_MAX_RESULTS) { truncated = true; break; }
      const ruleIndex = typeof result.ruleIndex === "number" ? `#${result.ruleIndex}` : null;
      const ruleId = str(result.ruleId, 200) ?? (ruleIndex ? str(rules.get(ruleIndex)?.id, 200) : null) ?? "unknown-rule";
      const rule = rules.get(ruleId) ?? (ruleIndex ? rules.get(ruleIndex) : undefined);
      const score = scoreOf(result.properties) ?? scoreOf(rule?.properties);
      const level = result.level ?? (isObj(rule?.defaultConfiguration) ? rule!.defaultConfiguration.level : undefined);
      const severity = score !== null ? severityFromScore(score) : severityFromLevel(level);
      const location = Array.isArray(result.locations) && isObj(result.locations[0]) && isObj(result.locations[0].physicalLocation) ? result.locations[0].physicalLocation : null;
      const path = location && isObj(location.artifactLocation) ? str(location.artifactLocation.uri, 300) : null;
      const startLine = location && isObj(location.region) ? location.region.startLine : null;
      const line = typeof startLine === "number" && Number.isInteger(startLine) && startLine > 0 ? startLine : null;
      const message = (isObj(result.message) ? str(result.message.text, 300) : null) ?? ruleId;
      const fingerprints = isObj(result.partialFingerprints) ? result.partialFingerprints : isObj(result.fingerprints) ? result.fingerprints : null;
      const toolFingerprint = fingerprints ? str(Object.keys(fingerprints).sort().map((k) => `${k}=${String(fingerprints[k])}`).join("|"), 1000) : null;
      findings.push({ tool, ruleId, severity, path, line, fingerprint: findingFingerprint(tool, ruleId, path, toolFingerprint, message), message });
    }
    if (truncated) break;
  }
  return { ok: true, tools: [...tools], findings, truncated };
}

/** An allowed finding: `<fingerprint> <YYYY-MM-DD> <reason>`, written in the check's settings. */
export interface AllowedFinding { fingerprint: string; until: string; reason: string }
export function parseAllowed(lines: readonly string[] | undefined): AllowedFinding[] {
  return (lines ?? []).flatMap((line) => { const m = ALLOWED_FINDING_RE.exec(line.trim()); return m ? [{ fingerprint: m[1]!, until: m[2]!, reason: m[3]! }] : []; });
}
/** Allowed through the end of its date (UTC); from the next day the finding counts again. */
export function allowanceActive(a: AllowedFinding, now: Date): boolean {
  const end = Date.parse(`${a.until}T23:59:59.999Z`);
  return Number.isFinite(end) && now.getTime() <= end;
}

export type SeverityCounts = Record<SarifSeverity, number>;
const zero = (): SeverityCounts => ({ critical: 0, high: 0, medium: 0, low: 0, note: 0 });
const ORDER: Record<SarifSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3, note: 4 };

export interface SarifEvaluation {
  status: "passed" | "failed" | "error";
  reason: "over_findings_limit" | "sarif_truncated" | null;
  /** Every finding, by severity. */
  total: SeverityCounts;
  /** What the limits were applied to: new findings (newOnly) or all, less allowed ones. */
  counted: SeverityCounts;
  newOnly: boolean;
  /** newOnly with no earlier passing release to compare with: every finding counts as new, and this says so. */
  noBaseline: boolean;
  allowed: number;
  expiredAllowances: number;
  /** The findings that decided it first, then the rest, at most 50; `new` is null without newOnly. */
  findings: Array<Omit<SarifFinding, "message"> & { new: boolean | null; allowed: boolean }>;
  /** The baseline a later release compares with: every finding except allowed ones, so an allowance that ends is never hidden by newOnly. */
  fingerprints: string[];
}

export function evaluateSarifScan(input: {
  reportedStatus: "passed" | "failed" | "error";
  parsed: { findings: SarifFinding[]; truncated: boolean };
  maxCritical: number; maxHigh: number; newOnly: boolean;
  baselineFingerprints: readonly string[] | null;
  allowed: readonly AllowedFinding[];
  now: Date;
}): SarifEvaluation {
  const baseline = input.newOnly && input.baselineFingerprints ? new Set(input.baselineFingerprints) : null;
  const active = new Map(input.allowed.filter((a) => allowanceActive(a, input.now)).map((a) => [a.fingerprint, a]));
  const total = zero(); const counted = zero();
  let allowed = 0;
  const seen = new Set<string>();
  const rows: SarifEvaluation["findings"] = [];
  for (const f of input.parsed.findings) {
    total[f.severity]++;
    const isNew = input.newOnly ? !(baseline?.has(f.fingerprint) ?? false) : null;
    const isAllowed = active.has(f.fingerprint);
    if (isAllowed) allowed++;
    else if (isNew !== false) counted[f.severity]++;
    if (!seen.has(f.fingerprint)) { seen.add(f.fingerprint); rows.push({ tool: f.tool, ruleId: f.ruleId, severity: f.severity, path: f.path, line: f.line, fingerprint: f.fingerprint, new: isNew, allowed: isAllowed }); }
  }
  const decides = (r: SarifEvaluation["findings"][number]) => !r.allowed && r.new !== false && (r.severity === "critical" || r.severity === "high");
  rows.sort((a, b) => Number(decides(b)) - Number(decides(a)) || ORDER[a.severity] - ORDER[b.severity]);
  const expiredAllowances = input.allowed.filter((a) => !allowanceActive(a, input.now) && seen.has(a.fingerprint)).length;
  const over = counted.critical > input.maxCritical || counted.high > input.maxHigh;
  // A report cut short can't prove it is under the limits: it fails closed unless it is already over them.
  const status = over ? "failed" : input.parsed.truncated ? "error" : input.reportedStatus;
  return {
    status, reason: over ? "over_findings_limit" : input.parsed.truncated ? "sarif_truncated" : null,
    total, counted, newOnly: input.newOnly, noBaseline: input.newOnly && input.baselineFingerprints === null,
    allowed, expiredAllowances, findings: rows.slice(0, SARIF_KEPT_FINDINGS), fingerprints: [...seen].filter((fp) => !active.has(fp)),
  };
}

/** One line for people: what the scan found and what V19 did with it. */
export function sarifSummary(e: SarifEvaluation, limits: { maxCritical: number; maxHigh: number }): string {
  const all = SARIF_SEVERITIES.reduce((n, s) => n + e.total[s], 0);
  const scope = e.newOnly ? (e.noBaseline ? "new findings (no earlier passing release to compare with, so all of them count)" : "new findings") : "findings";
  const head = `${all} finding${all === 1 ? "" : "s"}: ${e.total.critical} critical, ${e.total.high} high, ${e.total.medium} medium, ${e.total.low} low.`;
  const judged = `Counted ${scope}: ${e.counted.critical} critical, ${e.counted.high} high (limits ${limits.maxCritical} and ${limits.maxHigh}).`;
  const extra = [e.allowed ? `${e.allowed} allowed` : "", e.expiredAllowances ? `${e.expiredAllowances} allowance${e.expiredAllowances === 1 ? "" : "s"} expired` : "", e.reason === "sarif_truncated" ? `only the first ${SARIF_MAX_RESULTS} findings were read, so it can't pass` : ""].filter(Boolean).join("; ");
  return `${head} ${judged}${extra ? ` ${extra[0]!.toUpperCase()}${extra.slice(1)}.` : ""}`;
}
