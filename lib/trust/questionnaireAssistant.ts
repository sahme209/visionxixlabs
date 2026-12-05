/**
 * Answers a reviewer's own security questionnaire from text the Trust Center already publishes.
 * A reviewer pastes their questions (one per line, or copied straight from a spreadsheet) and
 * gets the closest published answer for each, with its source link and how close the match is.
 * It never writes a new answer: a question with no published match says so and points to the
 * Security topic on the contact page. Runs in the browser; the questions are never sent anywhere.
 */
import { searchTrustScored, trustSearchKindLabel, type TrustSearchEntry } from "./trustSearch";

export const MAX_QUESTIONS = 150;
const MAX_QUESTION_LENGTH = 400;
/** Share of a question's words a published entry must match to count as a likely answer. */
const LIKELY_COVERAGE = 0.5;

export type MatchStrength = "likely" | "related" | "none";

export interface AssistedAnswer {
  readonly question: string;
  readonly strength: MatchStrength;
  /** The best published entry, or null when nothing published matches. */
  readonly match: TrustSearchEntry | null;
  /** Up to two other published entries worth reading. */
  readonly alsoSee: ReadonlyArray<TrustSearchEntry>;
}

export const NO_MATCH_HREF = "/contact?topic=security";

const STRENGTH_LABEL: Record<MatchStrength, string> = {
  likely: "Likely answer",
  related: "Related, check it",
  none: "No published answer",
};

export function matchStrengthLabel(strength: MatchStrength): string {
  return STRENGTH_LABEL[strength];
}

/** Strips list numbering and question ids such as "1.", "Q3:", "IAM-02 -" or "a)". */
function cleanQuestion(line: string): string {
  return line
    .replace(/^\s*(?:[-*•]\s+|\(?[a-z0-9]{1,3}[.)]\s+|q\d+[.:)]?\s+|[a-z]{2,5}-\d{1,3}\s*[-:.)]?\s+)/i, "")
    .trim()
    .slice(0, MAX_QUESTION_LENGTH);
}

/**
 * Splits pasted text into questions. Each line is one question; a line copied from a spreadsheet
 * keeps its longest cell, which is nearly always the question text.
 */
export function splitQuestions(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const cells = raw.split("\t").map((c) => c.trim()).filter(Boolean);
    const longest = cells.sort((a, b) => b.length - a.length)[0] ?? "";
    const question = cleanQuestion(longest);
    if (question.length < 4 || !/[a-z]/i.test(question)) continue;
    out.push(question);
    if (out.length >= MAX_QUESTIONS) break;
  }
  return out;
}

export function answerQuestion(question: string): AssistedAnswer {
  const results = searchTrustScored(question, 3);
  const [best, ...rest] = results;
  if (!best) return { question, strength: "none", match: null, alsoSee: [] };
  const strength: MatchStrength = best.coverage >= LIKELY_COVERAGE ? "likely" : "related";
  return { question, strength, match: best.entry, alsoSee: rest.map((r) => r.entry) };
}

export function answerQuestionnaire(text: string): AssistedAnswer[] {
  return splitQuestions(text).map(answerQuestion);
}

export function assistantSummary(answers: ReadonlyArray<AssistedAnswer>): Record<MatchStrength, number> {
  const counts: Record<MatchStrength, number> = { likely: 0, related: 0, none: 0 };
  for (const a of answers) counts[a.strength] += 1;
  return counts;
}

function csvCell(value: string): string {
  // A leading =, +, - or @ would run as a formula in a spreadsheet, so it is quoted away.
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** The answers as a CSV the reviewer can paste back into their own sheet. */
export function assistedAnswersCsv(answers: ReadonlyArray<AssistedAnswer>, origin = "https://visionxixlabs.com"): string {
  const header = ["Your question", "Match", "Published answer", "Answer", "Detail", "Type", "Source"];
  const rows = answers.map((a) => {
    const m = a.match;
    const source = `${origin}${m ? m.href : NO_MATCH_HREF}`;
    return [
      a.question,
      matchStrengthLabel(a.strength),
      m ? m.title : "",
      m ? m.verdict : "",
      m ? m.body : "Nothing published answers this yet. Ask through the Security topic on the contact page.",
      m ? trustSearchKindLabel(m.kind) : "",
      source,
    ];
  });
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}
