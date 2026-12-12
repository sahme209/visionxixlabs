/**
 * Contact form "this might already answer it" (pure, no I/O).
 *
 * While a person types on /contact, V19 looks the message up in the public
 * docs answers (the same grounded index as Ask V19, no AI call) and shows a
 * reviewed answer above the Send button. It never stops anyone sending.
 */

export const SUGGEST_MIN_CHARS = 25;
export const SUGGEST_MAX_CHARS = 1000;
export const SUGGEST_DEBOUNCE_MS = 700;
const SHOWN_ANSWER_CHARS = 320;

export interface SuggestAnswer {
  status: "answered" | "suggestions" | "guarded";
  answer: string;
  sources: { title: string; href: string }[];
}

export interface ContactSuggestion {
  answer: string;
  links: { title: string; href: string }[];
}

/** The question to look up, or null when the message is too short, too long or only a pasted note. */
export function suggestionQuery(message: string): string | null {
  const text = message.replace(/\s+/g, " ").trim();
  if (text.length < SUGGEST_MIN_CHARS || text.length > SUGGEST_MAX_CHARS) return null;
  return text;
}

/** Only confident, reviewed answers are shown; guarded or unsure answers show nothing. */
export function contactSuggestion(a: SuggestAnswer | null | undefined): ContactSuggestion | null {
  if (!a || a.status !== "answered" || !a.answer.trim()) return null;
  const links = a.sources.filter((s) => s.href.startsWith("/") && s.href !== "/contact").slice(0, 3);
  const body = a.answer.replace(/\s+/g, " ").trim();
  const answer = body.length > SHOWN_ANSWER_CHARS ? `${body.slice(0, SHOWN_ANSWER_CHARS - 1).trimEnd()}…` : body;
  return { answer, links };
}
