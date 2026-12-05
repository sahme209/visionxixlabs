/**
 * Customer feedback for the founder (pure): every message from the in-app feedback button, how
 * the mood moves week by week, which pages frustrate people most and the words that keep coming
 * back in frustrated messages. Read-only; nobody is contacted from here.
 */

export type Sentiment = "happy" | "neutral" | "frustrated";
export type SentimentFilter = Sentiment | "all";
export interface FeedbackItem { id: string; org: string | null; email: string | null; sentiment: string; page: string | null; message: string; at: string }

export interface FeedbackReview {
  total: number;
  counts: Record<Sentiment, number>;
  frustratedShare: number | null;
  /** 12 UTC weeks (Monday start), oldest first. */
  weekly: Array<{ week: string; happy: number; neutral: number; frustrated: number }>;
  pages: Array<{ page: string; total: number; frustrated: number }>;
  themes: Array<{ word: string; count: number }>;
  items: FeedbackItem[];
  filter: SentimentFilter;
  shown: number;
}

export const SENTIMENTS: readonly Sentiment[] = ["happy", "neutral", "frustrated"];
export const SENTIMENT_TEXT: Record<SentimentFilter, string> = { all: "All", frustrated: "Frustrated", neutral: "Neutral", happy: "Happy" };
export const parseSentiment = (v: unknown): SentimentFilter => (typeof v === "string" && Object.hasOwn(SENTIMENT_TEXT, v) ? (v as SentimentFilter) : "all");

/** Older records used "negative"/"positive"; anything unknown counts as neutral. */
export function normalizeSentiment(s: string): Sentiment {
  if (s === "frustrated" || s === "negative") return "frustrated";
  if (s === "happy" || s === "positive") return "happy";
  return "neutral";
}

const STOP = new Set("a an and are as at be but by can cant could did do does dont for from get got had has have how i im if in into is it its just like me more my no not now of on one only or our out so some still than that the their them then there this to too up us very was we were what when where which while who why will with would you your v19 app page please thanks thank".split(" "));

function mondayOf(t: number): string {
  const d = new Date(t);
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

/** A page path with ids and query removed, so /dashboard/runs/abc123 groups with every run. */
export function pageGroup(path: string | null): string {
  if (!path) return "Unknown page";
  const clean = path.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  return clean.split("/").map((s) => (/\d/.test(s) && s.length >= 6 ? ":id" : s)).join("/") || "/";
}

export function feedbackReview(rows: FeedbackItem[], now: Date, filter: SentimentFilter = "all", limit = 100): FeedbackReview {
  const counts: Record<Sentiment, number> = { happy: 0, neutral: 0, frustrated: 0 };
  for (const r of rows) counts[normalizeSentiment(r.sentiment)] += 1;

  const thisWeek = Date.parse(mondayOf(now.getTime()));
  const weekly = Array.from({ length: 12 }, (_, i) => ({ week: new Date(thisWeek - (11 - i) * 7 * 86_400_000).toISOString().slice(0, 10), happy: 0, neutral: 0, frustrated: 0 }));
  const wi = new Map(weekly.map((w, i) => [w.week, i]));
  for (const r of rows) { const i = wi.get(mondayOf(Date.parse(r.at))); if (i !== undefined) weekly[i][normalizeSentiment(r.sentiment)] += 1; }

  const pages = new Map<string, { total: number; frustrated: number }>();
  for (const r of rows) {
    const k = pageGroup(r.page), p = pages.get(k) ?? { total: 0, frustrated: 0 };
    p.total += 1; if (normalizeSentiment(r.sentiment) === "frustrated") p.frustrated += 1; pages.set(k, p);
  }

  const words = new Map<string, number>();
  for (const r of rows) {
    if (normalizeSentiment(r.sentiment) !== "frustrated") continue;
    for (const w of new Set(r.message.toLowerCase().replace(/[^a-z0-9\s'-]/g, " ").split(/\s+/).map((x) => x.replace(/^['-]+|['-]+$/g, "").replace(/'/g, "")))) {
      if (w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)) words.set(w, (words.get(w) ?? 0) + 1);
    }
  }

  const picked = rows.filter((r) => filter === "all" || normalizeSentiment(r.sentiment) === filter).sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  const items = picked.slice(0, limit);
  return {
    total: rows.length, counts,
    frustratedShare: rows.length ? Math.round((counts.frustrated / rows.length) * 100) / 100 : null,
    weekly,
    pages: [...pages].map(([page, p]) => ({ page, ...p })).sort((a, b) => b.frustrated - a.frustrated || b.total - a.total || a.page.localeCompare(b.page)).slice(0, 10),
    themes: [...words].filter(([, c]) => c >= 2).map(([word, count]) => ({ word, count })).sort((a, b) => b.count - a.count || a.word.localeCompare(b.word)).slice(0, 12),
    items, filter, shown: items.length,
  };
}
