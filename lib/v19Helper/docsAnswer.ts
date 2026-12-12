/**
 * Docs grounding for the V19 AI helper. Pure.
 *
 * The helper used to show a whole knowledge-base entry (up to 1,500 characters) as its answer,
 * often about something next to the question. Now:
 * - `docsExcerpts` picks the few sentences from the docs that are actually about the question
 *   (sentence level, weighted by how rare each matching word is), skipping release notes;
 * - V19's own model gets those sentences as facts and writes the answer in its own words;
 * - with no model reachable, `composeDocsAnswer` gives a short, direct answer built from those
 *   sentences (and the page the person is on), still labelled "From the docs".
 */
import { answerQuestion, tokenize, type AnswerIndex } from "@/lib/support/answerKernel";
import type { HelperPage, HelperSurface } from "./helperKernel";
import { helperIntentAnswer, pagePurposeAnswer } from "./helperIntents";

export type DocsExcerpt = { title: string; href: string; text: string };

/** Release notes say what shipped when, not how to do something: never an answer. */
const NOT_AN_ANSWER = /^\/docs\/whats-new(?:#|$)/;
const MAX_EXCERPT = 420;
const MAX_ANSWER = 480;
/** Share of the question's meaning (weighted by how rare each word is) an excerpt must carry. */
export const MIN_COVERAGE = 0.6;
const PAGE_QUESTION = /\b(explain (this|the) (page|screen)|what am i looking at|what can i do|what is (this|here)|what does (this|it) do|what('s| is) this (page|for)|needs? my attention|on this page|here\??$)/i;
const SETUP_FIRST = /\b(set ?up|start|begin)\b.*\bfirst\b|\bfirst steps?\b|\bwhere (do|should) i (start|begin)\b|\bget(ting)? started\b/i;

function idf(index: AnswerIndex, term: string): number {
  const df = index.df.get(term) ?? 0;
  return Math.log(1 + (index.docs.length - df + 0.5) / (df + 0.5));
}

/** A long sentence cut to its first clause, so an answer stays short without ending mid-thought. */
export function shortSentence(sentence: string, max = 240): string {
  if (sentence.length <= max) return sentence;
  const colon = sentence.indexOf(": ");
  if (colon >= 40 && colon < max) return `${sentence.slice(0, colon).trimEnd()}.`;
  const cut = Math.max(sentence.lastIndexOf("; ", max), sentence.lastIndexOf(", ", max));
  return cut >= 60 ? `${sentence.slice(0, cut).trimEnd()}…` : `${sentence.slice(0, max - 1).trimEnd()}…`;
}

export function splitSentences(text: string): string[] {
  return text.replace(/\s+/g, " ").trim()
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'`(*])/)
    .map(s => s.trim())
    .filter(s => s.length > 1);
}

/** Share of the question's term weight found in a set of words. */
function coverage(weights: ReadonlyMap<string, number>, words: ReadonlySet<string>): number {
  let total = 0, hit = 0;
  for (const [t, w] of weights) { total += w; if (words.has(t)) hit += w; }
  return total > 0 ? hit / total : 0;
}

/** A code sample or settings line from a docs page (`{`…`}`, NAME=value, a shell prompt). */
const CODE_LIKE = /[{}`]|\b[A-Z][A-Z0-9_]{2,}=|(^|\s)\$ \S/;

/** Starts by pointing back ("It", "This", "Then"...), so it needs the sentence before it. */
const LEANS_BACK = /^(it|this|that|these|those|they|then|there|also|so|otherwise|here)\b/i;

/** Words of the question that carry meaning; page questions also count the page's own words. */
export function questionTerms(question: string, page?: HelperPage): string[] {
  const terms = tokenize(question);
  if (page && PAGE_QUESTION.test(question)) terms.push(...tokenize(`${page.label} ${page.hint ?? ""}`));
  if (SETUP_FIRST.test(question)) terms.push("setup", "first", "connect", "repository", "workspace");
  return [...new Set(terms)];
}

/**
 * The docs that answer the question, cut down to the sentences that matter: at most `k` excerpts,
 * best first, each from one docs entry. The entries are ranked by the support assistant's own
 * answer ranking (whole entries, title weighted); inside each entry its opening sentence (which
 * states the answer) is kept, plus the sentences that carry the question's words. Empty when the
 * docs don't answer the question with enough confidence.
 */
export function docsExcerpts(index: AnswerIndex, question: string, opts: { page?: HelperPage; k?: number; surface?: HelperSurface } = {}): DocsExcerpt[] {
  // A common question's plain-words answer leads, so the model answers from it too.
  const intent = helperIntentAnswer(question, opts.surface ?? "desktop");
  const lead: DocsExcerpt[] = intent ? [{ title: intent.title, href: intent.href, text: intent.answer }] : [];
  return [...lead, ...rankedExcerpts(index, question, opts)].filter((e, i, all) => all.findIndex(o => o.href === e.href) === i).slice(0, opts.k ?? 3);
}

function rankedExcerpts(index: AnswerIndex, question: string, opts: { page?: HelperPage; k?: number }): DocsExcerpt[] {
  const terms = questionTerms(question, opts.page);
  if (terms.length === 0) return [];
  const ranked = answerQuestion(index, terms.join(" "));
  if (ranked.status !== "answered") return [];
  const byKey = new Map(index.docs.map(d => [`${d.entry.href}\u0000${d.entry.title}`, d.entry]));
  const weights = new Map(terms.map(t => [t, idf(index, t)]));
  const out: DocsExcerpt[] = [];
  for (const source of ranked.sources) {
    if (out.length >= (opts.k ?? 3)) break;
    const entry = byKey.get(`${source.href}\u0000${source.title}`);
    if (!entry || NOT_AN_ANSWER.test(entry.href)) continue;
    const sentences = splitSentences(entry.body).map(sentence => shortSentence(sentence));
    const scores = sentences.map(sentence => {
      const words = new Set(tokenize(sentence));
      let hit = 0;
      for (const [t, w] of weights) if (words.has(t)) hit += w;
      return hit / (1 + sentence.length / 400);
    });
    // Code samples and settings lines read as noise in a sentence answer.
    sentences.forEach((sentence, at) => { if (CODE_LIKE.test(sentence)) scores[at] = -1; });
    const best = Math.max(0, ...scores);
    const opening = sentences.findIndex(sentence => !CODE_LIKE.test(sentence));
    if (opening < 0) continue;
    const picked = new Set<number>([opening]);
    scores.map((score, at) => ({ score, at })).filter(x => x.at !== opening && x.score > 0 && x.score >= best * 0.6)
      .sort((a, b) => b.score - a.score || a.at - b.at).slice(0, 2)
      .forEach(x => { picked.add(x.at); if (LEANS_BACK.test(sentences[x.at]) && !CODE_LIKE.test(sentences[x.at - 1])) picked.add(x.at - 1); });
    let text = "";
    for (const at of [...picked].sort((a, b) => a - b)) {
      const add = text ? `${text} ${sentences[at]}` : sentences[at];
      if (text && add.length > MAX_EXCERPT) break;
      text = add;
    }
    if (text.length > MAX_EXCERPT) text = `${text.slice(0, MAX_EXCERPT - 1).trimEnd()}…`;
    // Only sentences that are really about the question: most of its meaning, by rarity, must be
    // in the excerpt or the section's title. Otherwise it's a neighbouring topic, never an answer.
    if (coverage(weights, new Set([...tokenize(text), ...tokenize(entry.title)])) < MIN_COVERAGE) continue;
    out.push({ title: entry.title, href: entry.href, text });
  }
  return out;
}

/**
 * The helper's answer when no model is reachable: a short, direct answer to the question.
 * A common question gets its plain-words answer (helperIntents), "what can I do here" gets what
 * the page is for, anything else the best docs entry cut to the sentences that matter. Null
 * when none of those fits, so the caller says so plainly.
 */
export function composeDocsAnswer(question: string, page: HelperPage, excerpts: readonly DocsExcerpt[], surface: HelperSurface = "desktop"): { answer: string; open?: string; fromIntent?: true } | null {
  const intent = helperIntentAnswer(question, surface);
  if (intent) return { answer: intent.answer, fromIntent: true, ...(intent.open ? { open: intent.open } : {}) };
  if (PAGE_QUESTION.test(question)) {
    const purpose = pagePurposeAnswer(page);
    if (purpose) return { answer: `${purpose} Ask me about anything specific you see here.` };
    if (page.label !== "this page") return { answer: `This is ${page.label}. Ask me about anything specific you see here, or how to do something, and I'll point you to the right place.` };
  }
  const best = excerpts[0]?.text.trim();
  if (!best) return null;
  return { answer: best.length > MAX_ANSWER ? `${best.slice(0, MAX_ANSWER - 1).trimEnd()}…` : best };
}

/**
 * V19 Support's answer to a how-to question (email, contact form and chat), from the same
 * grounding as the helper: a common question's plain-words answer first, else the few docs
 * sentences that are about the question, never a whole docs entry. Not answered when the docs
 * don't answer it with confidence, so Support asks for detail instead of guessing.
 */
export function supportDocsAnswer(index: AnswerIndex, question: string): { answered: boolean; answer: string; sources: { title: string; href: string }[] } {
  const intent = helperIntentAnswer(question, "cockpit");
  if (intent) return { answered: true, answer: intent.answer, sources: [{ title: intent.title, href: intent.href }] };
  const excerpts = rankedExcerpts(index, question, { k: 3 });
  const best = excerpts[0]?.text.trim();
  if (!best) return { answered: false, answer: "", sources: [] };
  return { answered: true, answer: best.length > MAX_ANSWER ? `${best.slice(0, MAX_ANSWER - 1).trimEnd()}…` : best, sources: excerpts.map(e => ({ title: e.title, href: e.href })) };
}
