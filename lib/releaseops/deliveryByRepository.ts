/**
 * Delivery metrics per repository (pure), for the Insights table and the CSV / API export.
 * Counts only recorded workflow runs: a run is succeeded or failed only when its stored
 * conclusion says so. Lead time for changes (commit to finished successful deployment) uses only
 * runs whose commit time was recorded from the exact deployed commit; others are left out.
 */
export interface DeliveryRow { repositoryFullName: string; status: string; conclusion: string | null; createdAt: Date; completedAt: Date | null; rollbackStatus: string; sourceCommittedAt?: Date | null }
export interface RepositoryDelivery {
  repository: string;
  deployments: number;
  perWeek: number;
  succeeded: number;
  failed: number;
  /** Failed share of finished runs, 0–100, or null with no finished runs. */
  failureRatePercent: number | null;
  /** Median recorded run time (created to completed), seconds. */
  medianSeconds: number | null;
  rollbacks: number;
  lastDeploymentAt: string | null;
  /** Median commit-to-successful-deployment time, seconds, or null when no run has a recorded commit time. */
  medianLeadTimeSeconds: number | null;
  /** Successful runs that had a recorded commit time (the lead-time sample size). */
  leadTimeSamples: number;
}

const FAILED = new Set(["failure", "cancelled", "timed_out", "action_required", "startup_failure"]);
const ROLLED_BACK = new Set(["in_progress", "succeeded", "failed"]);

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

export function deliveryByRepository(rows: readonly DeliveryRow[], windowDays: number): RepositoryDelivery[] {
  const groups = new Map<string, DeliveryRow[]>();
  for (const r of rows) (groups.get(r.repositoryFullName) ?? groups.set(r.repositoryFullName, []).get(r.repositoryFullName)!).push(r);
  const out: RepositoryDelivery[] = [];
  for (const [repository, list] of groups) {
    const succeeded = list.filter((r) => r.conclusion === "success" && r.completedAt).length;
    const failed = list.filter((r) => r.conclusion !== null && FAILED.has(r.conclusion) && r.completedAt).length;
    const durations = list.filter((r) => r.completedAt && r.completedAt >= r.createdAt).map((r) => Math.round((r.completedAt!.getTime() - r.createdAt.getTime()) / 1000));
    const leadTimes = list
      .filter((r) => r.conclusion === "success" && r.completedAt && r.sourceCommittedAt && r.completedAt >= r.sourceCommittedAt)
      .map((r) => Math.round((r.completedAt!.getTime() - r.sourceCommittedAt!.getTime()) / 1000));
    const last = list.reduce<Date | null>((m, r) => (!m || r.createdAt > m ? r.createdAt : m), null);
    out.push({
      repository,
      deployments: list.length,
      perWeek: Math.round((list.length / (windowDays / 7)) * 10) / 10,
      succeeded,
      failed,
      failureRatePercent: succeeded + failed ? Math.round((failed / (succeeded + failed)) * 1000) / 10 : null,
      medianSeconds: median(durations),
      rollbacks: list.filter((r) => ROLLED_BACK.has(r.rollbackStatus)).length,
      lastDeploymentAt: last ? last.toISOString() : null,
      medianLeadTimeSeconds: median(leadTimes),
      leadTimeSamples: leadTimes.length,
    });
  }
  return out.sort((a, b) => b.deployments - a.deployments || a.repository.localeCompare(b.repository));
}

/** CSV with a header row; cells that a spreadsheet would treat as formulas are prefixed with an apostrophe. */
export function deliveryCsv(rows: readonly RepositoryDelivery[], windowDays: number): string {
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["repository", "window_days", "deployments", "per_week", "succeeded", "failed", "failure_rate_percent", "median_run_seconds", "rollbacks", "last_deployment_at", "median_lead_time_seconds", "lead_time_samples"];
  const body = rows.map((r) => [r.repository, windowDays, r.deployments, r.perWeek, r.succeeded, r.failed, r.failureRatePercent, r.medianSeconds, r.rollbacks, r.lastDeploymentAt, r.medianLeadTimeSeconds, r.leadTimeSamples].map(cell).join(","));
  return [head.join(","), ...body].join("\n") + "\n";
}

export const DELIVERY_ROW_LIMIT = 20_000;
export const parseWindowDays = (raw: string | null) => {
  const n = Number(raw ?? "30");
  return Number.isInteger(n) && n >= 7 && n <= 90 ? n : null;
};
