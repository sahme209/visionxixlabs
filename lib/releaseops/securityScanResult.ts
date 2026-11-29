/**
 * Security scan results (pure). When CI reports finding counts, V19 applies the check's limits itself,
 * so a pipeline cannot pass a scan that is over its critical or high limit. Without counts, the reported
 * status stands, as before.
 */
export interface FindingCounts { critical: number; high: number; medium?: number; low?: number }
export type SecurityScanReason = "over_findings_limit" | null;

export function evaluateSecurityScan(input: { reportedStatus: "passed" | "failed" | "error"; findings: FindingCounts | null; maxCritical: number; maxHigh: number }): { status: "passed" | "failed" | "error"; reason: SecurityScanReason } {
  if (!input.findings) return { status: input.reportedStatus, reason: null };
  if (input.findings.critical > input.maxCritical || input.findings.high > input.maxHigh) return { status: "failed", reason: "over_findings_limit" };
  return { status: input.reportedStatus, reason: null };
}
