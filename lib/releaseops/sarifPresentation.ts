/**
 * How a SARIF security scan result is shown, the pure side: one sentence that says whether it blocks and why,
 * the findings that decide it first, and a ready allow line for a finding someone has judged acceptable.
 * No runtime imports (the cockpit's client bundle reads it; fingerprints are computed on the server).
 */

export type SarifFindingView = { tool: string; ruleId: string; severity: string; path: string | null; line: number | null; fingerprint: string; new: boolean | null; allowed: boolean };
export type SarifResultView = {
  summary: string;
  counted?: { critical: number; high: number } | null;
  newOnly?: boolean;
  noBaseline?: boolean;
  findings: SarifFindingView[];
};

const RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, note: 4 };

/** A finding that counts toward the limits: not allowed, and new when only new findings count. */
export function findingBlocks(f: SarifFindingView): boolean {
  return !f.allowed && f.new !== false && (f.severity === "critical" || f.severity === "high");
}

/** The findings that block first, then by severity; allowed and already-seen ones last. */
export function orderFindings(findings: readonly SarifFindingView[]): SarifFindingView[] {
  const weight = (f: SarifFindingView) => (findingBlocks(f) ? 0 : f.allowed || f.new === false ? 2 : 1);
  return [...findings].sort((a, b) => weight(a) - weight(b) || (RANK[a.severity] ?? 9) - (RANK[b.severity] ?? 9));
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One sentence, most important first: does this scan stop the release, and what would let it through. */
export function sarifHeadline(input: { status: string; statusReason?: string | null; counted?: { critical: number; high: number } | null; limits: { maxCritical: number; maxHigh: number }; newOnly?: boolean }): string {
  const scope = input.newOnly ? "new " : "";
  if (input.statusReason === "sarif_truncated") return "The report had more findings than V19 reads, so this scan can't pass. Narrow the scan or split it, then report again.";
  const c = input.counted;
  if (input.statusReason === "over_findings_limit" && c) {
    const over: string[] = [];
    if (c.critical > input.limits.maxCritical) over.push(`${plural(c.critical, `${scope}critical finding`)} (limit ${input.limits.maxCritical})`);
    if (c.high > input.limits.maxHigh) over.push(`${plural(c.high, `${scope}high finding`)} (limit ${input.limits.maxHigh})`);
    return `Blocks the release: ${over.join(" and ")}. Fix them, or allow one you've judged acceptable with a reason and a last day.`;
  }
  if (input.status === "passed") return c && c.critical + c.high > 0 ? `Within the limits: ${c.critical} ${scope}critical and ${c.high} ${scope}high counted.` : `No ${scope}critical or high findings. Nothing blocks the release.`;
  if (input.status === "error") return "The scan reported an error, so it doesn't count as passing.";
  if (input.status === "failed") return "The scanner reported a failure, so this scan blocks the release.";
  return "";
}

/** A day `days` after `today` as YYYY-MM-DD (UTC). */
export function dayAfter(today: Date, days: number): string {
  return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days)).toISOString().slice(0, 10);
}

/** The line to paste into Allowed findings: the fingerprint, a last day 30 days out, and a reason the person must write. */
export function allowLine(fingerprint: string, today: Date, days = 30): string {
  return `${fingerprint} ${dayAfter(today, days)} `;
}

/** Where the finding is, in plain words. */
export function findingWhere(f: SarifFindingView): string {
  if (!f.path) return "no file named";
  return f.line ? `${f.path}:${f.line}` : f.path;
}
