/**
 * V19 Hosting Speed Insights: Core Web Vitals measured in real visitors' browsers by a small script on the app's
 * pages, summarized per app as the 75th percentile (the value 3 in 4 visits beat), rated with Google's thresholds.
 * Pure; safe in the browser.
 *
 * Rules:
 * - Five metrics: LCP, INP, CLS, FCP and TTFB. Values outside plausible ranges are dropped, never clamped.
 * - A path keeps no query or fragment; segments that look like ids (numbers, UUIDs, long hex) become ":id", so
 *   pages group by route and no visitor-specific value is stored.
 * - Nothing about the visitor is kept: no IP, cookie, user agent or id, only path, device class and the numbers.
 * - A p75 needs at least 5 measurements; fewer is "not enough visits yet", never a number.
 */
export type VitalName = "LCP" | "INP" | "CLS" | "FCP" | "TTFB";
export type Rating = "good" | "needs_improvement" | "poor";
export type Device = "desktop" | "mobile";

export const VITALS: Record<VitalName, { label: string; good: number; poor: number; max: number; unit: "ms" | "" ; what: string }> = {
  LCP: { label: "Largest Contentful Paint", good: 2500, poor: 4000, max: 60_000, unit: "ms", what: "how long the main content takes to appear" },
  INP: { label: "Interaction to Next Paint", good: 200, poor: 500, max: 30_000, unit: "ms", what: "how quickly the page answers a click, tap or key" },
  CLS: { label: "Cumulative Layout Shift", good: 0.1, poor: 0.25, max: 10, unit: "", what: "how much the layout jumps while loading" },
  FCP: { label: "First Contentful Paint", good: 1800, poor: 3000, max: 60_000, unit: "ms", what: "when the first text or image appears" },
  TTFB: { label: "Time to First Byte", good: 800, poor: 1800, max: 60_000, unit: "ms", what: "how long the server takes to start answering" },
};
export const VITAL_ORDER: VitalName[] = ["LCP", "INP", "CLS", "FCP", "TTFB"];
export const MIN_SAMPLES = 5;
export const VITALS_RETENTION_MS = 30 * 86_400_000;
export const MAX_BEACON_BYTES = 4096;

export function rating(name: VitalName, value: number): Rating {
  const t = VITALS[name];
  return value <= t.good ? "good" : value <= t.poor ? "needs_improvement" : "poor";
}

/** The value 3 in 4 measurements beat (nearest-rank), or null when there are fewer than MIN_SAMPLES. */
export function p75(values: number[]): number | null {
  if (values.length < MIN_SAMPLES) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.ceil(0.75 * s.length) - 1];
}

/** Path only, ids folded to ":id", at most 8 segments and 200 characters; null when it isn't a path. */
export function normalizePath(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//")) return null;
  const path = raw.split(/[?#]/)[0];
  const segs = path.split("/").filter(Boolean).slice(0, 8).map((s) => {
    let seg: string;
    try { seg = decodeURIComponent(s); } catch { return ":id"; }
    if (/^\d+$/.test(seg) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg) || /^[0-9a-f]{16,}$/i.test(seg) || /^[A-Za-z0-9_-]{24,}$/.test(seg) && /\d/.test(seg)) return ":id";
    return seg.replace(/[^\w.~:@!$&'()*+,;=-]/g, "-").slice(0, 60);
  });
  return `/${segs.join("/")}`.slice(0, 200);
}

export interface Beacon { appId: string; path: string; device: Device; metrics: Array<{ name: VitalName; value: number }> }

/** Reads what the script sends: {"a":appId,"p":path,"d":"m"|"d","m":{"LCP":1234,...}}. Null when unusable. */
export function parseBeacon(text: string): Beacon | null {
  if (text.length > MAX_BEACON_BYTES) return null;
  let body: unknown;
  try { body = JSON.parse(text); } catch { return null; }
  if (!body || typeof body !== "object") return null;
  const b = body as { a?: unknown; p?: unknown; d?: unknown; m?: unknown };
  if (typeof b.a !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(b.a)) return null;
  const path = normalizePath(b.p);
  if (!path || !b.m || typeof b.m !== "object") return null;
  const metrics: Beacon["metrics"] = [];
  for (const name of VITAL_ORDER) {
    const v = (b.m as Record<string, unknown>)[name];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= VITALS[name].max) metrics.push({ name, value: name === "CLS" ? Math.round(v * 1000) / 1000 : Math.round(v) });
  }
  if (!metrics.length) return null;
  return { appId: b.a, path, device: b.d === "m" ? "mobile" : "desktop", metrics };
}

/** Whether a page's host is one the app answers on (its default addresses and custom domains). */
export function hostAllowed(host: string | null, allowed: Iterable<string>): boolean {
  if (!host) return false;
  const h = host.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  for (const a of allowed) if (a.toLowerCase() === h) return true;
  return false;
}

export interface VitalSample { path: string; metric: string; value: number; device: string }
export interface MetricSummary { name: VitalName; p75: number | null; rating: Rating | null; count: number; goodShare: number | null }
export interface PathSummary { path: string; visits: number; lcp: number | null; inp: number | null; cls: number | null; worst: Rating | null }
export interface SpeedSummary {
  metrics: MetricSummary[];
  byDevice: Record<Device, { visits: number; lcp: number | null; rating: Rating | null }>;
  paths: PathSummary[];
  visits: number;
  headline: string;
}

const RANK: Record<Rating, number> = { good: 0, needs_improvement: 1, poor: 2 };

function metricSummary(name: VitalName, values: number[]): MetricSummary {
  const p = p75(values);
  return { name, p75: p, rating: p === null ? null : rating(name, p), count: values.length, goodShare: values.length >= MIN_SAMPLES ? values.filter((v) => rating(name, v) === "good").length / values.length : null };
}

export function formatVital(name: VitalName, value: number): string {
  if (name === "CLS") return value.toFixed(2);
  return value >= 1000 ? `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)} s` : `${Math.round(value)} ms`;
}

/**
 * Summary for the Speed tab. "Visits" counts LCP measurements (one per page view that painted). The headline names
 * the one metric that most needs work, or says all is well, or that there aren't enough visits yet.
 */
export function summarizeVitals(samples: VitalSample[]): SpeedSummary {
  const by = (pred: (s: VitalSample) => boolean, name: VitalName) => samples.filter((s) => s.metric === name && pred(s)).map((s) => s.value);
  const metrics = VITAL_ORDER.map((n) => metricSummary(n, by(() => true, n)));
  const device = (d: Device) => { const v = by((s) => s.device === d, "LCP"); const p = p75(v); return { visits: v.length, lcp: p, rating: p === null ? null : rating("LCP", p) }; };
  const pathNames = new Map<string, number>();
  for (const s of samples) if (s.metric === "LCP") pathNames.set(s.path, (pathNames.get(s.path) ?? 0) + 1);
  const paths: PathSummary[] = [...pathNames.entries()].map(([path, visits]) => {
    const lcp = p75(by((s) => s.path === path, "LCP")), inp = p75(by((s) => s.path === path, "INP")), cls = p75(by((s) => s.path === path, "CLS"));
    const ratings = ([["LCP", lcp], ["INP", inp], ["CLS", cls]] as Array<[VitalName, number | null]>).filter(([, v]) => v !== null).map(([n, v]) => rating(n, v!));
    return { path, visits, lcp, inp, cls, worst: ratings.length ? ratings.reduce((a, b) => (RANK[b] > RANK[a] ? b : a)) : null };
  }).sort((a, b) => (RANK[b.worst ?? "good"] - RANK[a.worst ?? "good"]) || (b.lcp ?? -1) - (a.lcp ?? -1) || b.visits - a.visits).slice(0, 10);
  const visits = metrics[0].count;
  const core = metrics.filter((m) => m.name === "LCP" || m.name === "INP" || m.name === "CLS");
  const rated = core.filter((m) => m.rating !== null);
  let headline: string;
  if (!rated.length) headline = visits ? `Not enough visits yet: ${visits} measured, ${MIN_SAMPLES} needed for a reliable number.` : "No visits measured yet. Add the script below to the app's pages.";
  else {
    const worst = rated.reduce((a, b) => (RANK[b.rating!] > RANK[a.rating!] ? b : a));
    headline = worst.rating === "good"
      ? `3 in 4 visits get a good experience on ${rated.map((m) => m.name).join(", ")}.`
      : `${worst.name} ${worst.rating === "poor" ? "is poor" : "needs improvement"}: 3 in 4 visits see ${formatVital(worst.name, worst.p75!)} or better (good is ${formatVital(worst.name, VITALS[worst.name].good)} or less).`;
  }
  return { metrics, byDevice: { desktop: device("desktop"), mobile: device("mobile") }, paths, visits, headline };
}

/** The script tag a person adds to the app's pages. */
export function speedSnippet(origin: string, appId: string): string {
  return `<script defer src="${origin}/v19/speed.js" data-app="${appId}"></script>`;
}
