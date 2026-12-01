/**
 * Code coverage results (pure). CI reports the line coverage it measured; V19 applies the check's minimum
 * and the largest allowed drop against the last passing release itself, so a pipeline cannot pass a
 * release whose coverage is under the bar. A failed or error report from CI always stands.
 */
export interface CoverageReport { linePercent: number; branchPercent?: number }
export type CoverageReason = "coverage_missing" | "below_minimum" | "coverage_dropped" | null;

export function evaluateCoverage(input: {
  reportedStatus: "passed" | "failed" | "error";
  coverage: CoverageReport | null;
  minLinePercent: number;
  maxDropPercent: number | null;
  previousLinePercent: number | null;
}): { status: "passed" | "failed" | "error"; reason: CoverageReason; dropPercent: number | null } {
  const drop = input.coverage && input.previousLinePercent !== null ? round(input.previousLinePercent - input.coverage.linePercent) : null;
  if (input.reportedStatus !== "passed") return { status: input.reportedStatus, reason: null, dropPercent: drop };
  // A passing report must carry the number, or V19 cannot check it.
  if (!input.coverage) return { status: "failed", reason: "coverage_missing", dropPercent: null };
  if (input.coverage.linePercent < input.minLinePercent) return { status: "failed", reason: "below_minimum", dropPercent: drop };
  if (input.maxDropPercent !== null && drop !== null && drop > input.maxDropPercent) return { status: "failed", reason: "coverage_dropped", dropPercent: drop };
  return { status: "passed", reason: null, dropPercent: drop };
}

/** Two decimals, so 80.1 - 80 is 0.1 and not 0.09999999999999432. */
function round(n: number): number {
  return Math.round(n * 100) / 100;
}
