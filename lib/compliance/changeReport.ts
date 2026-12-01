/**
 * Change-management report (pure) — the population an auditor samples for change controls
 * (for example SOC 2 CC8.1 or ISO 27001 A.8.32). One row per recorded deployment in the period,
 * with the evidence V19 holds for it and any exception, plus a SHA-256 digest of the rows.
 *
 * Only recorded facts are reported. V19 does not claim a control passed: a missing record is an
 * exception ("no_review_evidence", "blocking_check_missing"), never a silent pass.
 */
import { createHash } from "node:crypto";

export interface ChangeExecution {
  id: string; repository: string; environment: string; environmentId: string; tier: string | null;
  sourceRef: string | null; commit: string | null; triggeredBy: string; source: string;
  status: string; conclusion: string | null; rollbackStatus: string; branchPolicyId: string | null;
  pullRequestUrl: string | null; createdAt: Date; completedAt: Date | null;
  /** Change ticket the deployment ran under, and who approved it in V19 (emails), when recorded. */
  changeTicket?: string | null; approvedBy?: readonly string[];
}
/** actor = who used the bypass; agreedBy = the second owner or admin who agreed (empty if unknown). */
export interface BypassEvent { environmentId: string; createdAt: Date; summary: string; actor: string; agreedBy?: string }
export interface CheckResult { commit: string; checkKey: string; status: string; reportedAt: Date }

export type ChangeException = "emergency_bypass" | "no_review_evidence" | "no_branch_policy" | "blocking_check_failed" | "blocking_check_missing" | "deployment_failed";
export interface ChangeRow {
  id: string; date: string; repository: string; environment: string; production: boolean;
  commit: string; ref: string; triggeredBy: string; source: string;
  branchPolicy: "enforced" | "none"; reviewEvidence: string; checks: "passed" | "failed" | "missing" | "none_required";
  emergencyBypass: boolean; bypassUsedBy: string; bypassApprovedBy: string; changeTicket: string; approvedBy: string; outcome: string; rollback: string; exceptions: ChangeException[];
}
export interface ChangeReport {
  kind: "v19.change_report"; version: 1; organizationId: string; from: string; to: string; generatedAt: string;
  totals: { deployments: number; production: number; withExceptions: number; byException: Record<ChangeException, number> };
  rows: ChangeRow[]; digest: string; truncated: boolean;
}

const FAILED = new Set(["failure", "cancelled", "timed_out", "action_required", "startup_failure"]);
/** An emergency bypass is recorded just before its deployment, for the same environment and commit. */
const BYPASS_WINDOW_MS = 10 * 60 * 1000;

export const isProductionTier = (tier: string | null) => tier === "prod";

function checksFor(commit: string | null, blocking: readonly string[], results: ReadonlyMap<string, CheckResult[]>): ChangeRow["checks"] {
  if (!blocking.length) return "none_required";
  const rs = commit ? results.get(commit.toLowerCase()) ?? [] : [];
  let missing = false;
  for (const key of blocking) {
    // The latest report for each check decides it, so a rerun that passed is not counted as a failure.
    const latest = rs.filter((r) => r.checkKey === key).sort((a, b) => b.reportedAt.getTime() - a.reportedAt.getTime())[0];
    if (!latest) { missing = true; continue; }
    if (latest.status !== "passed") return "failed";
  }
  return missing ? "missing" : "passed";
}

export function buildChangeReport(input: {
  organizationId: string; from: Date; to: Date; generatedAt: Date; truncated: boolean;
  executions: readonly ChangeExecution[]; bypasses: readonly BypassEvent[]; checkResults: readonly CheckResult[]; blockingChecks: readonly string[];
}): ChangeReport {
  const results = new Map<string, CheckResult[]>();
  for (const r of input.checkResults) (results.get(r.commit.toLowerCase()) ?? results.set(r.commit.toLowerCase(), []).get(r.commit.toLowerCase())!).push(r);
  const byException = { emergency_bypass: 0, no_review_evidence: 0, no_branch_policy: 0, blocking_check_failed: 0, blocking_check_missing: 0, deployment_failed: 0 } as Record<ChangeException, number>;
  const rows: ChangeRow[] = [...input.executions].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map((e) => {
    const production = isProductionTier(e.tier);
    const bypass = input.bypasses.find((b) => b.environmentId === e.environmentId && e.commit && b.summary.includes(e.commit) && b.createdAt <= e.createdAt && e.createdAt.getTime() - b.createdAt.getTime() <= BYPASS_WINDOW_MS);
    const checks = checksFor(e.commit, input.blockingChecks, results);
    const exceptions: ChangeException[] = [];
    if (bypass) exceptions.push("emergency_bypass");
    if (production && !e.pullRequestUrl) exceptions.push("no_review_evidence");
    if (production && !e.branchPolicyId && !bypass) exceptions.push("no_branch_policy");
    if (checks === "failed") exceptions.push("blocking_check_failed");
    if (checks === "missing") exceptions.push("blocking_check_missing");
    if (e.conclusion && FAILED.has(e.conclusion)) exceptions.push("deployment_failed");
    for (const x of exceptions) byException[x]++;
    return {
      id: e.id, date: e.createdAt.toISOString(), repository: e.repository, environment: e.environment, production,
      commit: e.commit ?? "", ref: e.sourceRef ?? "", triggeredBy: e.triggeredBy, source: e.source,
      branchPolicy: e.branchPolicyId ? "enforced" : "none", reviewEvidence: e.pullRequestUrl ?? "", checks,
      emergencyBypass: Boolean(bypass), bypassUsedBy: bypass?.actor ?? "", bypassApprovedBy: bypass?.agreedBy ?? "",
      changeTicket: e.changeTicket ?? "", approvedBy: (e.approvedBy ?? []).join(" "),
      outcome: e.conclusion ?? e.status, rollback: e.rollbackStatus, exceptions,
    };
  });
  const digest = createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  return {
    kind: "v19.change_report", version: 1, organizationId: input.organizationId,
    from: input.from.toISOString(), to: input.to.toISOString(), generatedAt: input.generatedAt.toISOString(),
    totals: { deployments: rows.length, production: rows.filter((r) => r.production).length, withExceptions: rows.filter((r) => r.exceptions.length).length, byException },
    rows, digest, truncated: input.truncated,
  };
}

const CSV_COLUMNS: (keyof ChangeRow)[] = ["id", "date", "repository", "environment", "production", "commit", "ref", "triggeredBy", "source", "branchPolicy", "reviewEvidence", "checks", "emergencyBypass", "bypassUsedBy", "bypassApprovedBy", "changeTicket", "approvedBy", "outcome", "rollback", "exceptions"];

/** CSV of the rows; formula-like cells are prefixed with an apostrophe so spreadsheets do not run them. */
export function changeReportCsv(r: ChangeReport): string {
  const cell = (v: unknown) => {
    let s = Array.isArray(v) ? v.join(" ") : v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [CSV_COLUMNS.join(","), ...r.rows.map((row) => CSV_COLUMNS.map((c) => cell(row[c])).join(","))].join("\n") + `\n# sha256 of rows: ${r.digest}\n`;
}

/** Parses an inclusive UTC date range (YYYY-MM-DD), at most 366 days. */
export function parseRange(fromRaw: string | null, toRaw: string | null, now: Date): { from: Date; to: Date } | null {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const to = toRaw ? (day.test(toRaw) ? new Date(`${toRaw}T23:59:59.999Z`) : null) : now;
  const from = fromRaw ? (day.test(fromRaw) ? new Date(`${fromRaw}T00:00:00.000Z`) : null) : to ? new Date(to.getTime() - 90 * 86_400_000) : null;
  if (!from || !to || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) return null;
  if (to.getTime() - from.getTime() > 366 * 86_400_000) return null;
  return { from, to };
}
