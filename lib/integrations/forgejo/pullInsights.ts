/**
 * Repository insights from its pull requests: how fast changes land, how
 * big they are, how quickly someone reviews them and what has been left
 * open. Pure; the insights page reads the pull requests and reviews.
 */

export type SizeBand = "S" | "M" | "L" | "XL";
export const SIZE_BANDS: readonly SizeBand[] = ["S", "M", "L", "XL"];

/** Same thresholds as the size label on the pull request list. */
export function sizeBand(additions: number | null, deletions: number | null): SizeBand | null {
  if (additions === null || deletions === null) return null;
  const total = additions + deletions;
  if (total > 1000) return "XL";
  if (total > 400) return "L";
  if (total > 100) return "M";
  return "S";
}

export interface InsightPull {
  number: number;
  title: string;
  state: "open" | "closed" | "merged";
  draft: boolean;
  createdAt: string | null;
  mergedAt: string | null;
  additions: number | null;
  deletions: number | null;
  authorLogin: string;
}

export interface PullInsights {
  windowDays: number;
  merged: number;
  /** Merged pull requests per week, oldest week first. */
  weekly: Array<{ weekStart: string; merged: number }>;
  medianHoursToMerge: number | null;
  p90HoursToMerge: number | null;
  sizes: Record<SizeBand, number>;
  /** Merged pull requests the server didn't give a size for. */
  sizeUnknown: number;
  /** Hours from opening to the first review by someone other than the author, over the sampled pull requests. */
  medianHoursToFirstReview: number | null;
  reviewedBeforeMerge: { reviewed: number; sampled: number };
  open: number;
  openAges: Array<{ label: string; count: number }>;
  oldestOpen: { number: number; title: string; days: number } | null;
  topAuthors: Array<{ login: string; merged: number }>;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[index] * 10) / 10;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(value * 10) / 10;
}

const time = (value: string | null) => { if (!value) return null; const at = Date.parse(value); return Number.isFinite(at) ? at : null; };

export function pullInsights(input: {
  pulls: readonly InsightPull[];
  /** First review time by someone other than the author, keyed by pull number; missing = not sampled. */
  firstReviewAt: ReadonlyMap<number, string | null>;
  now: Date;
  windowDays?: number;
  weeks?: number;
}): PullInsights {
  const windowDays = input.windowDays ?? 30;
  const weeks = input.weeks ?? 8;
  const now = input.now.getTime();
  const since = now - windowDays * DAY;
  const merged = input.pulls.filter((pull) => pull.state === "merged" && (time(pull.mergedAt) ?? 0) >= since);

  const hoursToMerge = merged.flatMap((pull) => { const a = time(pull.createdAt); const b = time(pull.mergedAt); return a !== null && b !== null && b >= a ? [(b - a) / HOUR] : []; });
  const sizes: Record<SizeBand, number> = { S: 0, M: 0, L: 0, XL: 0 };
  let sizeUnknown = 0;
  for (const pull of merged) { const band = sizeBand(pull.additions, pull.deletions); if (band) sizes[band] += 1; else sizeUnknown += 1; }

  const weekStart = now - weeks * 7 * DAY;
  const weekly = Array.from({ length: weeks }, (_, index) => {
    const start = weekStart + index * 7 * DAY;
    const end = start + 7 * DAY;
    return {
      weekStart: new Date(start).toISOString().slice(0, 10),
      merged: input.pulls.filter((pull) => { const at = time(pull.mergedAt); return pull.state === "merged" && at !== null && at >= start && at < end; }).length,
    };
  });

  const reviewHours: number[] = [];
  let reviewed = 0;
  let sampled = 0;
  for (const pull of input.pulls) {
    if (!input.firstReviewAt.has(pull.number)) continue;
    const opened = time(pull.createdAt);
    const first = time(input.firstReviewAt.get(pull.number) ?? null);
    if (pull.state === "merged") { sampled += 1; if (first !== null) reviewed += 1; }
    if (opened !== null && first !== null && first >= opened) reviewHours.push((first - opened) / HOUR);
  }

  const open = input.pulls.filter((pull) => pull.state === "open");
  const ages = open.map((pull) => ({ pull, days: Math.max(0, Math.floor((now - (time(pull.createdAt) ?? now)) / DAY)) }));
  const openAges = [
    { label: "Under a day", count: ages.filter((row) => row.days < 1).length },
    { label: "1–7 days", count: ages.filter((row) => row.days >= 1 && row.days < 7).length },
    { label: "7–30 days", count: ages.filter((row) => row.days >= 7 && row.days < 30).length },
    { label: "30+ days", count: ages.filter((row) => row.days >= 30).length },
  ];
  const oldest = [...ages].sort((a, b) => b.days - a.days || a.pull.number - b.pull.number)[0];

  const authors = new Map<string, number>();
  for (const pull of merged) authors.set(pull.authorLogin, (authors.get(pull.authorLogin) ?? 0) + 1);

  return {
    windowDays,
    merged: merged.length,
    weekly,
    medianHoursToMerge: median(hoursToMerge),
    p90HoursToMerge: percentile(hoursToMerge, 90),
    sizes,
    sizeUnknown,
    medianHoursToFirstReview: median(reviewHours),
    reviewedBeforeMerge: { reviewed, sampled },
    open: open.length,
    openAges,
    oldestOpen: oldest ? { number: oldest.pull.number, title: oldest.pull.title, days: oldest.days } : null,
    topAuthors: [...authors].map(([login, count]) => ({ login, merged: count })).sort((a, b) => b.merged - a.merged || a.login.localeCompare(b.login)).slice(0, 5),
  };
}

/** "3.5 h", "2.1 days" — short durations for the insights page. */
export function formatHours(hours: number | null): string {
  if (hours === null) return "—";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.round(hours * 10) / 10} h`;
  return `${Math.round((hours / 24) * 10) / 10} days`;
}

/** The first review on a pull request by someone other than its author. */
export function firstReviewTime(reviews: ReadonlyArray<{ login: string; submittedAt: string | null; state: string }>, author: string): string | null {
  const times = reviews
    .filter((review) => review.login.toLowerCase() !== author.toLowerCase() && review.state !== "PENDING" && review.submittedAt)
    .map((review) => review.submittedAt as string)
    .filter((value) => Number.isFinite(Date.parse(value)))
    .sort((a, b) => Date.parse(a) - Date.parse(b));
  return times[0] ?? null;
}
