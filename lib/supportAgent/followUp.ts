/**
 * V19 Support: understanding a follow-up in the same conversation (pure; no I/O).
 *
 * Each message is classified on its own, so a short follow-up such as "still didn't get it"
 * or "what about Windows?" has no topic of its own and would fall through to a docs search.
 * Here such a message takes the topic of the previous turn, and the details a customer sends
 * after V19 Support asked for them are searched together with the original question.
 */
import type { SupportIntent } from "./kernel";

export interface PreviousTurn {
  intent: string | null;
  status: string | null;
  /** The customer's previous message, as stored on the conversation. */
  customerText: string | null;
}

export interface FollowUpDecision {
  intent: SupportIntent;
  /** Text to search the documentation with (only differs for a how-to follow-up). */
  docsQuery: string;
  /** True when the topic was taken from the previous turn. */
  carried: boolean;
}

/**
 * Topics a short follow-up may continue. Legal, privacy, security, abuse and money-moving
 * topics are left out on purpose: those always need the customer's own words for the new message.
 */
const CARRY: ReadonlySet<SupportIntent> = new Set<SupportIntent>([
  "password_reset", "email_verification", "download_help", "incident_status",
  "billing_question", "cancel_subscription", "access_role", "pricing",
]);

/** Topics whose follow-up sends the customer another email link. */
export const LINK_SENDING_INTENTS: ReadonlySet<SupportIntent> = new Set<SupportIntent>(["password_reset", "email_verification"]);

/** At most this many reset or verification links are sent in one conversation; after that a person takes over. */
export const MAX_LINKS_PER_CONVERSATION = 2;

const MAX_FOLLOW_UP_WORDS = 25;
const FOLLOW_UP_CUE = /\b(still|again|didn'?t|did not|haven'?t|hasn'?t|never (came|arrived|got)|nothing (came|arrived|yet)|not (yet|arrived|received|there)|no (email|link|luck)|same (problem|thing|issue|error))\b|^\s*(and|also|what about|how about)\b/i;

/** A short message that reads as a continuation rather than a new question. */
export function isShortFollowUp(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (t.split(/\s+/).length > MAX_FOLLOW_UP_WORDS) return false;
  return FOLLOW_UP_CUE.test(t);
}

const isIntent = (v: string | null): v is SupportIntent => typeof v === "string" && v.length > 0;

export function resolveFollowUp(input: { intent: SupportIntent; subject: string; text: string; previous: PreviousTurn | null }): FollowUpDecision {
  const own = `${input.subject} ${input.text}`.trim();
  const base: FollowUpDecision = { intent: input.intent, docsQuery: own, carried: false };
  const prev = input.previous;
  // A message with a topic of its own is always answered on that topic.
  if (input.intent !== "how_to" || !prev || !isIntent(prev.intent)) return base;

  // V19 Support asked for detail on a how-to question: search with the question and the detail together.
  if (prev.intent === "how_to" && prev.status === "needs_info" && prev.customerText) {
    return { intent: "how_to", docsQuery: `${prev.customerText.slice(0, 1_000)} ${own}`.trim(), carried: true };
  }

  if (CARRY.has(prev.intent) && isShortFollowUp(input.text)) {
    return { intent: prev.intent, docsQuery: own, carried: true };
  }
  return base;
}
