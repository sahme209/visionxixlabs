/**
 * Usage falling (pure): is a workspace using V19 clearly less in the last 28 days than in the 28
 * before? Activity is counted events (product usage plus deployments). Under "nothing changed" the
 * two windows have the same rate, so given n = recent + prior events, `recent` follows
 * Binomial(n, 1/2). The one-sided p-value P(X <= recent) says how surprising a drop that large would
 * be by chance. A drop is called only when it is both large (half or less) and unlikely by chance
 * (p < 0.05), and there were enough events before to judge (at least 10). It is a signal to look,
 * never proof the customer is leaving. Rising use is judged the same way from the other side: at
 * least double, with P(X >= recent) < 0.05, a sign of a team growing into V19.
 */

export const DROP_WINDOW_DAYS = 28;
/** Fewer events than this in the earlier window and there is too little to judge. */
export const MIN_PRIOR = 10;
/** The recent window must be at most this share of the earlier one. */
export const MAX_RATIO = 0.5;
export const ALPHA = 0.05;
/** For rising use, the recent window must be at least this multiple of the earlier one. */
export const MIN_RISE_RATIO = 2;

export interface WindowCounts { recent: number; prior: number }
export interface UsageChange extends WindowCounts {
  /** recent / prior, or null when there was nothing before. */
  ratio: number | null;
  /** Whole percent change, negative for a drop; null when there was nothing before. */
  changePct: number | null;
  /** One-sided chance of a drop at least this large if the rate had not changed; null when not judged. */
  pValue: number | null;
  falling: boolean;
  /** Clearly more use: at least double, enough events before, and unlikely by chance (upper tail p < ALPHA). */
  rising: boolean;
}

/** P(X <= k) for X ~ Binomial(n, 1/2), summed in log space so large n does not underflow. */
export function binomialLowerTail(k: number, n: number): number {
  if (!Number.isInteger(k) || !Number.isInteger(n) || n < 0) throw new RangeError("binomialLowerTail needs whole numbers");
  if (k < 0) return 0;
  if (k >= n) return 1;
  // ln C(n, i) built term by term: C(n, i + 1) = C(n, i) * (n - i) / (i + 1).
  const lnHalf = n * Math.log(0.5);
  const logs: number[] = [];
  let lnC = 0;
  for (let i = 0; i <= k; i++) {
    logs.push(lnC + lnHalf);
    lnC += Math.log(n - i) - Math.log(i + 1);
  }
  const m = Math.max(...logs);
  const sum = logs.reduce((s, l) => s + Math.exp(l - m), 0);
  return Math.min(1, Math.exp(m + Math.log(sum)));
}

/** P(X >= k) for X ~ Binomial(n, 1/2): by symmetry, P(X <= n - k), so it keeps the same precision. */
export function binomialUpperTail(k: number, n: number): number {
  if (!Number.isInteger(k) || !Number.isInteger(n) || n < 0) throw new RangeError("binomialUpperTail needs whole numbers");
  return binomialLowerTail(n - k, n);
}

const whole = (v: number) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

export function usageChange(counts: WindowCounts): UsageChange {
  const recent = whole(counts.recent), prior = whole(counts.prior);
  if (prior === 0) return { recent, prior, ratio: null, changePct: null, pValue: null, falling: false, rising: false };
  const ratio = recent / prior;
  const changePct = Math.round((ratio - 1) * 100);
  if (prior < MIN_PRIOR) return { recent, prior, ratio, changePct, pValue: null, falling: false, rising: false };
  const n = recent + prior;
  if (ratio >= MIN_RISE_RATIO) {
    const pValue = binomialUpperTail(recent, n);
    return { recent, prior, ratio, changePct, pValue, falling: false, rising: pValue < ALPHA };
  }
  const pValue = binomialLowerTail(recent, n);
  return { recent, prior, ratio, changePct, pValue, falling: ratio <= MAX_RATIO && pValue < ALPHA, rising: false };
}

/** "Use up 150% (12 → 30 events, ...)" for a badge or reason line. */
export function usageRiseText(c: UsageChange): string {
  return `Use up ${Math.abs(c.changePct ?? 0)}% (${c.prior} → ${c.recent} events, last 4 weeks vs the 4 before)`;
}

/** "Use down 62% (40 → 15 events)" for a badge or reason line. */
export function usageDropText(c: UsageChange): string {
  return `Use down ${Math.abs(c.changePct ?? 0)}% (${c.prior} → ${c.recent} events, last 4 weeks vs the 4 before)`;
}
