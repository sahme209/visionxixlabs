/**
 * V19 Hosting usage, like Vercel's Usage page: requests, data sent, errors, deploys and build time per app, by day
 * and by environment. Pure; hostingUsageStore.ts reads the numbers.
 *
 * Where the numbers come from: days still inside the per-minute traffic retention (7 days) are summed from the
 * per-minute samples themselves, so they are exact even for days before daily totals were kept; older days come from
 * the daily totals kept since this feature shipped (USAGE_RETENTION_DAYS). A day with nothing recorded is zero only
 * after counting started; before that the tab says when counting began instead of showing zeros as if measured.
 * V19 runs on the workspace's own servers: none of this is billed by V19, so no price is ever shown.
 */

export const USAGE_RANGES = { "7d": 7, "30d": 30, "90d": 90 } as const;
export type UsageRange = keyof typeof USAGE_RANGES;
export const USAGE_RETENTION_DAYS = 400;
const DAY = 86_400_000;

export type DayTotals = { requests: number; bytesOut: number; status4xx: number; status5xx: number };
/** One slot's traffic on one UTC day (day = midnight UTC, ms). */
export type SlotDay = DayTotals & { slot: string; day: number };
export type UsageRollout = { slot: string; kind: string; status: string; createdAt: Date; buildSeconds: number | null };
export type UsageGroup = { key: string; name: string; slots: string[] };

export type UsageSummary = {
  range: UsageRange;
  days: Array<DayTotals & { day: string }>;
  totals: DayTotals & { errorRate: number | null; deploys: number; failedDeploys: number; buildSeconds: number; builds: number };
  previous: { requests: number; bytesOut: number } | null;
  groups: Array<DayTotals & { key: string; name: string; deploys: number; buildSeconds: number }>;
  countedSince: string | null;
  sentence: string;
};

export function dayStart(ms: number): number {
  return Math.floor(ms / DAY) * DAY;
}

/** Which source counts for a day: per-minute samples when the whole day is still kept, else the daily totals. */
export function daySource(day: number, now: number, sampleRetentionMs: number): "samples" | "daily" {
  return day >= now - sampleRetentionMs ? "samples" : "daily";
}

/** Picks one source per day (never both, so nothing is counted twice). */
export function mergeSources(samples: SlotDay[], daily: SlotDay[], now: number, sampleRetentionMs: number): SlotDay[] {
  return [
    ...samples.filter((r) => daySource(r.day, now, sampleRetentionMs) === "samples"),
    ...daily.filter((r) => daySource(r.day, now, sampleRetentionMs) === "daily"),
  ];
}

const zero = (): DayTotals => ({ requests: 0, bytesOut: 0, status4xx: 0, status5xx: 0 });
function add(a: DayTotals, b: DayTotals) { a.requests += b.requests; a.bytesOut += b.bytesOut; a.status4xx += b.status4xx; a.status5xx += b.status5xx; }

export function compactNumber(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, "")}k`;
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0).replace(/\.0$/, "")}M`;
}

export function bytesText(n: number): string {
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`;
  return `${(n / 1073741824).toFixed(2)} GB`;
}

function dateText(ms: number): string {
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function summarizeUsage(input: {
  range: UsageRange;
  now: number;
  rows: SlotDay[];
  /** Rows for the period just before the range, same length; null when that period wasn't fully counted. */
  previousRows: SlotDay[] | null;
  rollouts: UsageRollout[];
  groups: UsageGroup[];
  /** The first day anything was counted for this app (ms), or null when nothing ever was. */
  firstCountedDay: number | null;
}): UsageSummary {
  const n = USAGE_RANGES[input.range];
  const today = dayStart(input.now);
  const from = today - (n - 1) * DAY;
  const byDay = new Map<number, DayTotals>();
  for (let d = from; d <= today; d += DAY) byDay.set(d, zero());
  const groupOf = new Map<string, string>();
  for (const g of input.groups) for (const s of g.slots) groupOf.set(s, g.key);
  const groupTotals = new Map(input.groups.map((g) => [g.key, { ...zero(), deploys: 0, buildSeconds: 0 }]));
  const totals = zero();
  for (const r of input.rows) {
    const day = byDay.get(r.day);
    if (!day) continue;
    add(day, r); add(totals, r);
    const g = groupTotals.get(groupOf.get(r.slot) ?? "");
    if (g) add(g, r);
  }
  let deploys = 0, failedDeploys = 0, buildSeconds = 0, builds = 0;
  for (const ro of input.rollouts) {
    const t = ro.createdAt.getTime();
    if (t < from || t >= today + DAY) continue;
    deploys += 1;
    if (ro.status === "failed") failedDeploys += 1;
    if (ro.buildSeconds !== null) { buildSeconds += ro.buildSeconds; builds += 1; }
    const g = groupTotals.get(groupOf.get(ro.slot) ?? "");
    if (g) { g.deploys += 1; g.buildSeconds += ro.buildSeconds ?? 0; }
  }
  const previous = input.previousRows ? input.previousRows.reduce((p, r) => ({ requests: p.requests + r.requests, bytesOut: p.bytesOut + r.bytesOut }), { requests: 0, bytesOut: 0 }) : null;
  const countedSince = input.firstCountedDay !== null && input.firstCountedDay > from ? new Date(input.firstCountedDay).toISOString().slice(0, 10) : null;
  const days = [...byDay.entries()].map(([d, t]) => ({ day: new Date(d).toISOString().slice(0, 10), ...t }));
  const errorRate = totals.requests ? totals.status5xx / totals.requests : null;
  return {
    range: input.range, days,
    totals: { ...totals, errorRate, deploys, failedDeploys, buildSeconds, builds },
    previous,
    groups: input.groups.map((g) => ({ key: g.key, name: g.name, ...(groupTotals.get(g.key) as DayTotals & { deploys: number; buildSeconds: number }) }))
      .filter((g) => g.requests > 0 || g.deploys > 0 || input.groups.length <= 4),
    countedSince,
    sentence: usageSentence({ range: input.range, totals, previous, days, deploys, firstCountedDay: input.firstCountedDay, from }),
  };
}

function usageSentence(x: { range: UsageRange; totals: DayTotals; previous: { requests: number } | null; days: Array<DayTotals & { day: string }>; deploys: number; firstCountedDay: number | null; from: number }): string {
  if (x.firstCountedDay === null) return "Nothing has been counted for this app yet. Usage appears within a minute of the first request.";
  if (!x.totals.requests && !x.deploys) return `No requests and no deploys in the last ${USAGE_RANGES[x.range]} days.`;
  const parts: string[] = [];
  parts.push(`${compactNumber(x.totals.requests)} ${x.totals.requests === 1 ? "request" : "requests"} and ${bytesText(x.totals.bytesOut)} sent`);
  if (x.previous && x.previous.requests > 0) {
    const change = (x.totals.requests - x.previous.requests) / x.previous.requests;
    if (Math.abs(change) >= 0.05) parts[0] += `, ${change > 0 ? "up" : "down"} ${Math.round(Math.abs(change) * 100)}% on the ${USAGE_RANGES[x.range]} days before`;
  }
  const busiest = x.days.reduce((b, d) => (d.requests > b.requests ? d : b), x.days[0]);
  if (busiest && busiest.requests > 0 && x.days.filter((d) => d.requests > 0).length > 1) parts.push(`busiest day ${dateText(Date.parse(busiest.day))} (${compactNumber(busiest.requests)})`);
  return `${parts.join("; ")}.`;
}
