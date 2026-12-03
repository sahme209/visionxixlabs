/** Display helpers for V19 Hosting. Pure; safe in the browser (no Node imports). */
/** An SVG path for a small line chart: values (oldest first) scaled into width x height, highest at the top. */
export function sparklinePath(values: number[], width: number, height: number, max?: number): string {
  const v = values.filter((n) => Number.isFinite(n));
  if (v.length === 0) return "";
  const top = Math.max(max ?? Math.max(...v), 1e-9);
  const step = v.length > 1 ? width / (v.length - 1) : 0;
  return v.map((n, i) => `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${(height - (Math.min(n, top) / top) * height).toFixed(1)}`).join(" ");
}

/** Human duration between two times, e.g. "1m 12s". */
export function durationLabel(from: Date | string | null, to: Date | string | null): string | null {
  if (!from || !to) return null;
  const ms = new Date(to).getTime() - new Date(from).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
