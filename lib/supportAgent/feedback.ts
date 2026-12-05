/**
 * V19 Support's quality loop (pure).
 *
 * - Ratings: every answered email carries one "Did this solve it?" link. "Solved" closes the
 *   loop. "Not solved" needs a short note of what is still wrong; V19 Support then answers
 *   that note like a new message. A second "not solved" on the same conversation passes it
 *   to a person, so a customer is never stuck in a loop with the AI.
 * - Incident follow-ups: when V19 Support told a customer about a live problem, it remembers
 *   that and emails them once the problem clears (or forgets it after a week).
 * - Knowledge gaps: how-to questions the documentation could not answer are grouped by their
 *   main words, so the founder console shows which docs to write next.
 */

export type RatingValue = "solved" | "not_solved";
export const RATING_VALUES: readonly RatingValue[] = ["solved", "not_solved"];
export const isRatingValue = (v: unknown): v is RatingValue => v === "solved" || v === "not_solved";

export interface RatingRecord { reply: number; value: RatingValue; at: string; comment?: string }

export const RATING_COMMENT_MIN = 5;
export const RATING_COMMENT_MAX = 2_000;

export type RatingDecision =
  /** Same answer as last time for this reply; nothing to do. */
  | { kind: "unchanged" }
  | { kind: "thank" }
  /** Answer the note as a new customer message. */
  | { kind: "reopen" }
  | { kind: "escalate" }
  | { kind: "needs_comment" };

/**
 * What to do with one rating. `previous` is every earlier rating on the conversation.
 * A conversation already passed to a person only records the rating.
 */
export function decideRating(previous: readonly RatingRecord[], next: { reply: number; value: RatingValue; comment: string }, alreadyEscalated: boolean): RatingDecision {
  const comment = next.comment.trim();
  const sameReply = previous.filter((r) => r.reply === next.reply).at(-1);
  if (sameReply && sameReply.value === next.value && (next.value === "solved" || (sameReply.comment ?? "") === comment)) return { kind: "unchanged" };
  if (next.value === "solved") return { kind: "thank" };
  if (comment.length < RATING_COMMENT_MIN) return { kind: "needs_comment" };
  if (alreadyEscalated) return { kind: "unchanged" };
  const otherNotSolved = new Set(previous.filter((r) => r.value === "not_solved" && r.reply !== next.reply).map((r) => r.reply));
  return otherNotSolved.size >= 1 ? { kind: "escalate" } : { kind: "reopen" };
}

/** Adds or replaces the rating for one reply; keeps the newest 50. */
export function recordRating(previous: readonly RatingRecord[], r: RatingRecord): RatingRecord[] {
  return [...previous.filter((p) => p.reply !== r.reply), r].slice(-50);
}

export function readRatings(raw: unknown): RatingRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((x) => {
    if (!x || typeof x !== "object") return [];
    const r = x as Record<string, unknown>;
    if (!isRatingValue(r.value) || typeof r.reply !== "number" || !Number.isSafeInteger(r.reply) || typeof r.at !== "string") return [];
    return [{ reply: r.reply, value: r.value, at: r.at.slice(0, 40), ...(typeof r.comment === "string" ? { comment: r.comment.slice(0, RATING_COMMENT_MAX) } : {}) }];
  }).slice(-50);
}

/** The line added under an answered email. */
export function ratingFooter(url: string): string {
  return `Did this solve it? One click tells me: ${url}`;
}

// ---------------------------------------------------------------------------
// Incident follow-ups
// ---------------------------------------------------------------------------

export interface IncidentWatch { since: string; problems: string[] }
export const INCIDENT_WATCH_MAX_DAYS = 7;

export function readIncidentWatch(raw: unknown): IncidentWatch | null {
  if (!raw || typeof raw !== "object") return null;
  const w = raw as Record<string, unknown>;
  if (typeof w.since !== "string" || Number.isNaN(Date.parse(w.since))) return null;
  const problems = Array.isArray(w.problems) ? w.problems.filter((p): p is string => typeof p === "string").map((p) => p.slice(0, 200)).slice(0, 10) : [];
  return { since: w.since, problems };
}

export type IncidentFollowUp = "send" | "wait" | "expire";

/** Send once nothing is wrong any more; give up quietly after a week. */
export function incidentFollowUpAction(watch: IncidentWatch, currentProblems: readonly string[] | null, now: Date): IncidentFollowUp {
  if (now.getTime() - Date.parse(watch.since) > INCIDENT_WATCH_MAX_DAYS * 86_400_000) return "expire";
  if (currentProblems === null) return "wait"; // status unknown: never claim it's fixed
  return currentProblems.length === 0 ? "send" : "wait";
}

// ---------------------------------------------------------------------------
// Knowledge gaps
// ---------------------------------------------------------------------------

const STOP = new Set(("a an and are as at be but by can could do does did for from how i i'm im in into is it its me my no not of on or our please so that the their them there this to up was we what when where which who why will with would you your v19 hi hello hey thanks thank help need want trying try get got use using way just still also any some").split(" "));

export function gapKeywords(text: string): string[] {
  const words = text.toLowerCase().replace(/https?:\/\/\S+/g, " ").match(/[a-z][a-z0-9-]{2,}/g) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words) {
    const stem = w.length > 4 ? w.replace(/(ing|ed|es|s)$/, "") : w;
    if (STOP.has(w) || STOP.has(stem) || seen.has(stem)) continue;
    seen.add(stem);
    out.push(stem);
  }
  return out;
}

export interface KnowledgeGap { topic: string; questions: number; examples: string[]; lastAt: string }

/**
 * Groups unanswered questions. Each question joins the group whose words it shares most
 * (at least two shared words), else starts its own. Groups are named by their commonest words.
 */
export function knowledgeGaps(questions: readonly { text: string; at: string }[], limit = 8): KnowledgeGap[] {
  const groups: Array<{ words: Map<string, number>; texts: string[]; lastAt: string }> = [];
  for (const q of [...questions].sort((a, b) => a.at.localeCompare(b.at))) {
    const kw = gapKeywords(q.text);
    if (!kw.length) continue;
    let best: (typeof groups)[number] | null = null;
    let bestShared = 1;
    for (const g of groups) {
      const shared = kw.filter((w) => g.words.has(w)).length;
      if (shared > bestShared) { best = g; bestShared = shared; }
    }
    const g = best ?? { words: new Map<string, number>(), texts: [], lastAt: q.at };
    if (!best) groups.push(g);
    for (const w of kw) g.words.set(w, (g.words.get(w) ?? 0) + 1);
    g.texts.push(q.text.replace(/\s+/g, " ").trim().slice(0, 160));
    if (q.at > g.lastAt) g.lastAt = q.at;
  }
  return groups
    .map((g) => ({
      topic: [...g.words.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([w]) => w).join(" · "),
      questions: g.texts.length,
      examples: g.texts.slice(-3).reverse(),
      lastAt: g.lastAt,
    }))
    .sort((a, b) => b.questions - a.questions || b.lastAt.localeCompare(a.lastAt))
    .slice(0, limit);
}
