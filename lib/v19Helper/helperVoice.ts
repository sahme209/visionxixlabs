/**
 * How V19 AI talks: like someone who is there and is taking care of it.
 * Pure. Every reply acknowledges what the person asked, gives the answer or the step,
 * offers to do the next part (open the page, hand it to the Agent), and the panel
 * follows through: it says what it just did and checks the problem is actually sorted.
 *
 * Honesty rules stay: the helper is an AI and says so when asked; it only says "Done"
 * for what the panel itself just did (opened a page, put a request in the Agent box,
 * copied a request), never for an approval, a deploy or any change.
 */
import type { HelperPage, HelperReply, HelperSurface } from "./helperKernel";

export type Feeling = "greeting" | "thanks" | "stuck" | "doing" | "how" | "where" | "other";

const GREETING = /^(hi|hello|hey|hiya|good (morning|afternoon|evening))\b[\s!.,]*(v19( ai)?|there)?[\s!.,]*$/i;
const THANKS = /^(thanks?|thank you|thx|cheers|great|perfect|got it|that worked|it worked|all good)\b[\s\w!.,']{0,30}$/i;
const STUCK = /\b(not working|doesn'?t work|isn'?t working|won'?t|can'?t|cannot|couldn'?t|fail(ed|s|ing)?|error|broken|stuck|wrong|missing|nothing happens|keeps)\b/i;
/** A request to get something done (rather than a question about how). Approvals and merges stay with people. */
const DOING = /^(please\s+)?((can|could|would|will) you\s+(please\s+)?)?(deploy|ship|roll ?back|revert|create|add|invite|set ?up|raise|book|schedule|open a|start|run|connect)\b/i;
const HOW = /^(how|what'?s the way|what do i do)\b|\bhow (do|can|should|would) (i|we)\b/i;
const WHERE = /^where\b|\bwhere (is|are|do|can)\b|\bfind\b/i;

export function readFeeling(question: string): Feeling {
  const q = question.trim();
  if (GREETING.test(q)) return "greeting";
  if (THANKS.test(q)) return "thanks";
  if (STUCK.test(q)) return "stuck";
  if (DOING.test(q)) return "doing";
  if (HOW.test(q)) return "how";
  if (WHERE.test(q)) return "where";
  return "other";
}

/** Small, stable variety so the helper doesn't sound like a template. */
function pick(options: readonly string[], seed: string): string {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return options[h % options.length];
}

const OPENERS: Partial<Record<Feeling, readonly string[]>> = {
  stuck: ["Sorry you're running into that. Let's sort it out.", "Sorry about that. Let's get it working."],
  doing: ["Sure, I'll take you through it.", "Happy to help with that."],
  how: ["Sure, here's how.", "Happy to help with that.", "Sure, let's do it."],
  where: ["Here's where to find it.", "Sure, it's here."],
};

/** A reply that stands on its own (hello, thank you), with no lookup needed. */
export function smallTalkReply(question: string, page: HelperPage, surface: HelperSurface): string | null {
  const feeling = readFeeling(question);
  if (feeling === "greeting") return `Hi! I'm V19 AI, an AI assistant built into V19. What are you trying to get done${page.id === "home" ? "" : ` on ${page.label}`}? Tell me and I'll take you through it${surface === "desktop" ? ", or hand it to the Agent to do for you" : ""}.`;
  if (feeling === "thanks") return "You're welcome. I'm right here if anything else comes up.";
  return null;
}

/**
 * Wraps an answer found in the docs so it reads like someone helping: a short acknowledgement first,
 * then the answer, then what happens next (the page I can open, the Agent I can hand it to, or
 * "tell me how it goes").
 */
export function warmAnswer(question: string, answer: string, reply: { open?: HelperPage; agentTask?: string }, page: HelperPage, surface: HelperSurface): string {
  const feeling = readFeeling(question);
  const options = OPENERS[feeling];
  const opener = options ? pick(options, question.toLowerCase()) : "";
  let next = "";
  if (reply.open && reply.open.id !== page.id) next = `I can open ${reply.open.label} for you now.`;
  else if (reply.agentTask) next = surface === "desktop" ? "If you'd like, I can hand this to the Agent to do it with you." : "If you'd like, I can send this to the Agent in the desktop app to do it with you.";
  else if (feeling === "stuck" || feeling === "how" || feeling === "doing") next = "Tell me how it goes, and if something doesn't match what you see, I'll help from there.";
  return [opener, answer.trim(), next].filter(Boolean).join(" ");
}

/** When nothing in the docs fits: honest, and still taking care of it. */
export function notSureReply(question: string, surface: HelperSurface): string {
  const sorry = readFeeling(question) === "stuck" ? "Sorry you're running into that. " : "";
  const more = surface === "desktop"
    ? "You can also open Documentation, or set up V19 AI on this device for fuller answers."
    : "You can also open Help, or ask V19 AI in the desktop app, which runs V19's own model on your computer.";
  return `${sorry}I'm not sure about that one, and I'd rather not guess. Tell me a bit more about what you're trying to do, or what you see on screen, and I'll find the right place. ${more}`;
}

/** For a request to get something done, the request itself, ready for the Agent (which asks for approval where required). */
export function agentTaskFor(question: string): string | undefined {
  if (readFeeling(question) !== "doing") return undefined;
  const task = question.trim().replace(/^(please\s+)?((can|could|would|will) you\s+(please\s+)?)/i, "").replace(/\?+$/, "").trim();
  return task ? `${task.charAt(0).toUpperCase()}${task.slice(1)}` : undefined;
}

/**
 * Something only the Agent (or the person) can do, or a question about the workspace's own records:
 * the helper can't do it, but it doesn't leave the person there. It writes the request up for the
 * Agent, which asks for approval where the workspace requires it.
 */
export function handOffReply(question: string, kind: "action" | "records", surface: HelperSurface): HelperReply {
  const task = agentTaskFor(question) ?? question.trim().replace(/\?+$/, "").slice(0, 600);
  const press = surface === "desktop"
    ? "Press Hand to the Agent, read it, and press Send."
    : "Press Open in the desktop Agent, read it there, and press Send.";
  const answer = kind === "action"
    ? `I can't do that myself, but I can get it moving. I've written it up for the Agent below. ${press} The Agent takes it from there and asks for approval where your workspace requires it.`
    : `I can't see your workspace's own records from here, but the Agent can look that up for you. I've written it up below. ${press}`;
  return { answer, ...(task ? { agentTask: task } : {}) };
}

/* ---------- Follow-through: what the panel says after it does something ---------- */

export function afterOpening(page: HelperPage): string {
  return `Done, you're on ${page.label} now. Tell me if anything here isn't clear and I'll take you through it.`;
}

export function afterHandingToAgent(surface: HelperSurface, how: "box" | "link" | "copied"): string {
  if (how === "box") return "Done, it's in the Agent box. Read it and press Send, and the Agent takes it from there. It asks for approval where your workspace requires it. Come back to me if anything gets stuck.";
  if (how === "link") return "I've asked the V19 desktop app to open it in the Agent box. Nothing runs until you press Send there. If the app doesn't come up, press Copy and paste it into the Agent.";
  return surface === "cockpit" ? "Copied. Paste it into the Agent in the V19 desktop app and press Send; approvals still apply." : "Copied.";
}

/* ---------- Checking it's actually sorted ---------- */

export const CHECK_IN = "Did that sort it?";
export const CHECK_IN_YES = "Yes, thanks";
export const CHECK_IN_NO = "Not yet";

/**
 * Whether to ask "Did that sort it?" under a reply: only after a real answer to something
 * the person was trying to do. Not after hello or thanks, not when I said I'm not sure (I asked
 * them a question instead), and not when the next step is handing it to the Agent.
 */
export function wantsCheckIn(question: string, reply: { answer: string; agentTask?: string }): boolean {
  const feeling = readFeeling(question);
  if (feeling === "greeting" || feeling === "thanks") return false;
  if (reply.agentTask) return false;
  return !NOT_SURE.test(reply.answer);
}

const NOT_SURE = /\bI'm not sure about that one\b|\bI(?: couldn't|can't) find\b|\bI'm not sure\b/;

export function sortedReply(): string {
  return "Great, glad that's sorted. I'm right here if anything else comes up.";
}

/** "Not yet": say sorry, ask what happened, and offer the Agent for the original ask. */
export function notSortedReply(lastQuestion: string, surface: HelperSurface): HelperReply {
  const task = lastQuestion.trim().slice(0, 600);
  return {
    answer: `Sorry it's not sorted yet. What happened when you tried? Tell me what you see and I'll find another way.${task ? surface === "desktop" ? " Or I can hand it to the Agent to work on it with you." : " Or send it to the Agent in the desktop app to work on it with you." : ""}`,
    ...(task ? { agentTask: task } : {}),
  };
}

/** First thing the panel says, before anything is asked. */
export function helperWelcome(page: HelperPage, surface: HelperSurface): string {
  const where = page.id === "home" || page.label === "this page" ? "" : ` on ${page.label}`;
  return surface === "desktop"
    ? `Hi, I'm V19 AI, an AI assistant built into V19. Tell me what you're trying to get done${where} and I'll take you through it, open the right page, or hand it to the Agent to do with you.`
    : `Hi, I'm V19 AI, an AI assistant built into V19. Tell me what you're trying to get done${where} and I'll take you through it, open the right page, or send it to the Agent in the desktop app.`;
}

export const HELPER_THINKING = "Looking into it…";
export const HELPER_UNREACHABLE = "Sorry, I couldn't answer just now. Try again in a moment.";
