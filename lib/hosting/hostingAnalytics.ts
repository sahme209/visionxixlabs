/**
 * V19 Hosting web analytics (pure). The agent counts page views from the HTTPS proxy's access log: GET requests
 * for HTML that answered 2xx or 304, from browsers (known bots and tools are left out). Visitors are counted with
 * a hash of IP and browser plus a salt that changes every UTC day and never leaves the server, so no cookie, no
 * script and no IP address reaches V19. No I/O here.
 */

export const ANALYTICS_RETENTION_MS = 30 * 86_400_000;
export const ANALYTICS_RANGES = { "24h": { ms: 86_400_000, bucketMs: 3_600_000 }, "7d": { ms: 7 * 86_400_000, bucketMs: 86_400_000 }, "30d": { ms: 30 * 86_400_000, bucketMs: 86_400_000 } } as const;
export type AnalyticsRange = keyof typeof ANALYTICS_RANGES;

export interface Counted { name: string; count: number }
export interface AnalyticsSample { slot: string; pageViews: number; visitors: number; topPages: Array<{ path: string; count: number }>; referrers: Array<{ host: string; count: number }>; devices: Record<string, number>; browsers: Record<string, number>; os: Record<string, number> }

const SLOT_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const HOST_RE = /^[a-z0-9.-]{1,253}$/;
const LABEL_RE = /^[A-Za-z][A-Za-z0-9 .-]{0,23}$/;
const count = (v: unknown, max = 10_000_000) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? Math.min(v, max) : null);

function countMap(raw: unknown, keys?: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 20)) {
    const n = count(v);
    if (n !== null && n > 0 && (keys ? keys.includes(k) : LABEL_RE.test(k))) out[k] = n;
  }
  return out;
}

export function parseAnalytics(raw: unknown): AnalyticsSample[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 100).flatMap((item) => {
    const x = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const pageViews = count(x.pageViews), visitors = count(x.visitors);
    if (typeof x.slot !== "string" || !SLOT_RE.test(x.slot) || pageViews === null || visitors === null) return [];
    const topPages = (Array.isArray(x.topPages) ? x.topPages : []).slice(0, 20).flatMap((p) => {
      const y = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
      const path = typeof y.path === "string" ? y.path.replace(/[^\x21-\x7E]/g, "").slice(0, 120) : "";
      const n = count(y.count);
      return path.startsWith("/") && n ? [{ path, count: n }] : [];
    });
    const referrers = (Array.isArray(x.referrers) ? x.referrers : []).slice(0, 20).flatMap((p) => {
      const y = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
      const host = typeof y.host === "string" ? y.host.toLowerCase() : "";
      const n = count(y.count);
      return HOST_RE.test(host) && n ? [{ host, count: n }] : [];
    });
    return [{ slot: x.slot, pageViews, visitors: Math.min(visitors, pageViews), topPages, referrers, devices: countMap(x.devices, ["desktop", "mobile", "tablet"]), browsers: countMap(x.browsers), os: countMap(x.os) }];
  });
}

export interface StoredAnalytics { at: Date; pageViews: number; visitors: number; topPages: unknown; referrers: unknown; devices: unknown; browsers: unknown; os: unknown }

function mergeList(rows: StoredAnalytics[], field: "topPages" | "referrers", key: "path" | "host", limit = 10): Counted[] {
  const m = new Map<string, number>();
  for (const r of rows) for (const e of (Array.isArray(r[field]) ? r[field] as Array<Record<string, unknown>> : [])) {
    const k = typeof e[key] === "string" ? e[key] as string : null;
    if (k && typeof e.count === "number") m.set(k, (m.get(k) ?? 0) + e.count);
  }
  return [...m.entries()].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, limit);
}

function mergeMap(rows: StoredAnalytics[], field: "devices" | "browsers" | "os"): Counted[] {
  const m = new Map<string, number>();
  for (const r of rows) for (const [k, v] of Object.entries((r[field] && typeof r[field] === "object" ? r[field] : {}) as Record<string, unknown>)) if (typeof v === "number") m.set(k, (m.get(k) ?? 0) + v);
  return [...m.entries()].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export interface AnalyticsSummary {
  pageViews: number; visitors: number; viewsPerVisitor: number | null;
  /** Change against the range before, in percent; null when the range before had nothing. */
  pageViewsChange: number | null; visitorsChange: number | null;
  series: Array<{ at: string; pageViews: number; visitors: number }>;
  topPages: Counted[]; referrers: Counted[]; devices: Counted[]; browsers: Counted[]; os: Counted[];
}

const change = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);

/**
 * Totals, a series (hourly for 24h, daily otherwise) and top lists for `rows` within the range ending at `now`.
 * `previous` is the same length of time just before, for the change figures. Visitors add up per-minute "first
 * seen today" counts, so each visitor counts once per day; over 7 or 30 days a returning visitor counts once a day.
 */
export function summarizeAnalytics(rows: StoredAnalytics[], previous: StoredAnalytics[], range: AnalyticsRange, now: Date): AnalyticsSummary {
  const { ms, bucketMs } = ANALYTICS_RANGES[range];
  const start = now.getTime() - ms;
  const inRange = rows.filter((r) => r.at.getTime() > start && r.at.getTime() <= now.getTime());
  const pageViews = inRange.reduce((a, r) => a + r.pageViews, 0);
  const visitors = inRange.reduce((a, r) => a + r.visitors, 0);
  const prevViews = previous.reduce((a, r) => a + r.pageViews, 0);
  const prevVisitors = previous.reduce((a, r) => a + r.visitors, 0);
  const firstBucket = Math.floor(start / bucketMs) * bucketMs + bucketMs;
  const buckets = new Map<number, { pageViews: number; visitors: number }>();
  for (let t = firstBucket; t <= now.getTime(); t += bucketMs) buckets.set(t, { pageViews: 0, visitors: 0 });
  for (const r of inRange) {
    const t = Math.floor(r.at.getTime() / bucketMs) * bucketMs;
    const b = buckets.get(t) ?? buckets.get(firstBucket);
    if (b) { b.pageViews += r.pageViews; b.visitors += r.visitors; }
  }
  return {
    pageViews, visitors, viewsPerVisitor: visitors ? Math.round((pageViews / visitors) * 10) / 10 : null,
    pageViewsChange: change(pageViews, prevViews), visitorsChange: change(visitors, prevVisitors),
    series: [...buckets.entries()].map(([t, b]) => ({ at: new Date(t).toISOString(), ...b })),
    topPages: mergeList(inRange, "topPages", "path"), referrers: mergeList(inRange, "referrers", "host"),
    devices: mergeMap(inRange, "devices"), browsers: mergeMap(inRange, "browsers"), os: mergeMap(inRange, "os"),
  };
}
