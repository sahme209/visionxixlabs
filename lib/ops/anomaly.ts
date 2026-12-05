/**
 * Unusual-activity detection for the hourly ops watchdog (pure).
 *
 * Each metric is counted in rolling 24-hour windows: window 0 is the last 24 hours, windows
 * 1..14 are the two weeks before it. A spike is a count well above that baseline (robust
 * median + MAD test, with absolute floors so a quiet young product does not page on 0→2).
 * A drop is used only for sign-ups: none at all in a day that normally has several.
 *
 * Nothing here repairs anything; it tells the founder early, before customers write in.
 */

export type OpsMetric = "support_conversations" | "support_escalations" | "support_not_solved" | "signups";

export const OPS_METRIC_LABEL: Record<OpsMetric, string> = {
  support_conversations: "Support conversations",
  support_escalations: "Conversations passed to you",
  support_not_solved: "\"Not solved\" ratings",
  signups: "New sign-ups",
};

interface MetricRule { direction: "spike" | "drop"; minCount: number; minBaselineMedian: number }

export const OPS_METRIC_RULES: Record<OpsMetric, MetricRule> = {
  support_conversations: { direction: "spike", minCount: 10, minBaselineMedian: 0 },
  support_escalations: { direction: "spike", minCount: 4, minBaselineMedian: 0 },
  support_not_solved: { direction: "spike", minCount: 3, minBaselineMedian: 0 },
  signups: { direction: "drop", minCount: 0, minBaselineMedian: 5 },
};

export const ANOMALY_WINDOWS = 15;
const DAY = 86_400_000;

/** Counts timestamps into rolling 24-hour windows ending at `now` (index 0 = last 24 hours). */
export function rollingDailyCounts(times: readonly Date[], now: Date, windows = ANOMALY_WINDOWS): number[] {
  const counts = new Array<number>(windows).fill(0);
  for (const t of times) {
    const age = now.getTime() - t.getTime();
    if (age < 0) continue;
    const i = Math.floor(age / DAY);
    if (i < windows) counts[i]++;
  }
  return counts;
}

export function median(values: readonly number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface Anomaly { metric: OpsMetric; kind: "spike" | "drop"; current: number; baselineMedian: number; threshold: number }

/** One metric: `counts[0]` is the last 24 hours, the rest is the baseline. */
export function detectAnomaly(metric: OpsMetric, counts: readonly number[]): Anomaly | null {
  const rule = OPS_METRIC_RULES[metric];
  const [current = 0, ...baseline] = counts;
  if (baseline.length < 7) return null; // not enough history to call anything unusual
  const med = median(baseline);
  if (rule.direction === "drop") {
    if (med < rule.minBaselineMedian || current > 0) return null;
    return { metric, kind: "drop", current, baselineMedian: med, threshold: 0 };
  }
  const mad = median(baseline.map((v) => Math.abs(v - med)));
  const threshold = Math.max(rule.minCount, Math.ceil(med + 3 * Math.max(1.4826 * mad, 1)), Math.ceil(2 * med));
  return current >= threshold ? { metric, kind: "spike", current, baselineMedian: med, threshold } : null;
}

export function detectAnomalies(series: Partial<Record<OpsMetric, readonly number[]>>): Anomaly[] {
  return (Object.keys(OPS_METRIC_RULES) as OpsMetric[]).flatMap((m) => {
    const counts = series[m];
    const a = counts ? detectAnomaly(m, counts) : null;
    return a ? [a] : [];
  });
}

export function describeAnomaly(a: Anomaly): string {
  const base = Number.isInteger(a.baselineMedian) ? String(a.baselineMedian) : a.baselineMedian.toFixed(1);
  return a.kind === "drop"
    ? `${OPS_METRIC_LABEL[a.metric]}: none in the last 24 hours, against a usual ${base} a day.`
    : `${OPS_METRIC_LABEL[a.metric]}: ${a.current} in the last 24 hours, against a usual ${base} a day (alert level ${a.threshold}).`;
}

/** What the founder should look at first for each metric. */
export const OPS_METRIC_HINT: Record<OpsMetric, string> = {
  support_conversations: "A sudden rush of support messages usually means something broke. Check the status page and the newest conversations.",
  support_escalations: "More conversations than usual need a person. Open V19 Support in the founder console to see why.",
  support_not_solved: "Customers are saying V19 Support's answers didn't help. Read the notes under \"Not solved\" in the founder console.",
  signups: "Nobody signed up in a day that usually has several. Check that sign-in and the sign-up page work.",
};
