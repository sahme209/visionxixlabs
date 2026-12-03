/**
 * Weekly trends with a simple forecast (pure). A least-squares line through the last weeks is extended
 * forward; it is a direction to steer by, not a promise, and the page says so. Fewer than 4 weeks with
 * anything recorded gives no forecast.
 */
const DAY = 86_400_000;

export interface TrendSeries {
  key: string;
  label: string;
  weeks: Array<{ week: string; value: number }>;
  /** Projected weekly values after the last full week; empty when there is too little history. */
  forecast: Array<{ week: string; value: number }>;
  last4: number;
  prev4: number;
  /** Change of the last 4 weeks on the 4 before, as a whole percentage; null when the 4 before had none. */
  changePct: number | null;
  /** Sum of the forecast, rounded: what the trend line says the next weeks add up to. */
  forecastTotal: number | null;
}

/** Least-squares line through `values`, extended `ahead` steps, never below zero, one decimal. */
export function linearForecast(values: readonly number[], ahead: number): number[] {
  const n = values.length;
  if (n === 0 || ahead <= 0) return [];
  const mx = (n - 1) / 2, my = values.reduce((t, v) => t + v, 0) / n;
  let num = 0, den = 0;
  values.forEach((v, i) => { num += (i - mx) * (v - my); den += (i - mx) ** 2; });
  const slope = den === 0 ? 0 : num / den;
  return Array.from({ length: ahead }, (_, k) => Math.max(0, Math.round((my + slope * (n + k - mx)) * 10) / 10));
}

/** Counts per week for the last `weeks` whole weeks ending now (oldest first), then a forecast. */
export function trendSeries(key: string, label: string, dates: readonly (string | Date | null)[], now: Date, weeks = 12, ahead = 8): TrendSeries {
  const start = now.getTime() - weeks * 7 * DAY;
  const out = Array.from({ length: weeks }, (_, i) => ({ week: new Date(start + i * 7 * DAY).toISOString().slice(0, 10), value: 0 }));
  for (const d of dates) {
    if (d === null) continue;
    const t = typeof d === "string" ? Date.parse(d) : d.getTime();
    const i = Math.floor((t - start) / (7 * DAY));
    if (i >= 0 && i < weeks) out[i].value += 1;
  }
  const values = out.map((w) => w.value);
  const nonEmpty = values.filter((v) => v > 0).length;
  const f = nonEmpty >= 4 ? linearForecast(values, ahead) : [];
  const forecast = f.map((value, k) => ({ week: new Date(start + (weeks + k) * 7 * DAY).toISOString().slice(0, 10), value }));
  const last4 = values.slice(-4).reduce((t, v) => t + v, 0), prev4 = values.slice(-8, -4).reduce((t, v) => t + v, 0);
  return {
    key, label, weeks: out, forecast, last4, prev4,
    changePct: prev4 > 0 ? Math.round(((last4 - prev4) / prev4) * 100) : null,
    forecastTotal: f.length ? Math.round(f.reduce((t, v) => t + v, 0)) : null,
  };
}
