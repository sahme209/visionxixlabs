/**
 * Prompt caching plan for the direct Anthropic lane. Pure, no IO.
 *
 * An Agent turn sends the same framing and a growing conversation on every
 * step. Anthropic bills cached input at a fraction of the list price, but only
 * reads back what an earlier request marked, byte for byte. So the prompt is
 * cut where its parts change at different speeds, and each cut is marked:
 *
 *   1. the framing (same for every step and conversation of this Agent),
 *   2. the request's settings (same for every step of one turn),
 *   3. the conversation, in fixed-size pieces so the next step, which only
 *      adds to the end, finds this step's pieces again.
 *
 * The last, partly filled piece is never marked: it changes on the next step,
 * and marking it would pay the cache-write price for bytes never read back.
 */

/** Where the Agent's decision prompt changes speed. Kept in step with decisionLoop.ts by a test. */
export const CACHE_CUT_MARKERS = ["\n\nCurrent operation mode:\n", "\n\nConversation so far:\n"] as const;

/** Conversation piece size in UTF-16 units. 20 pieces (the provider's look-back) cover 160K characters added in one step. */
export const CACHE_PIECE_CHARS = 8_192;

export type CachePlanBlock = Readonly<{ text: string; cache: boolean }>;

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

/** Cuts the prompt into text blocks whose join is exactly the prompt; at most three are marked. */
export function anthropicCachePlan(prompt: string): CachePlanBlock[] {
  const blocks: CachePlanBlock[] = [];
  let rest = prompt;
  for (const marker of CACHE_CUT_MARKERS) {
    const at = rest.indexOf(marker);
    if (at <= 0) continue;
    blocks.push({ text: rest.slice(0, at), cache: true });
    rest = rest.slice(at);
  }
  // Without the conversation marker the remainder is one request's own text: nothing to share.
  const conversation = blocks.length > 0 && rest.startsWith(CACHE_CUT_MARKERS[1]);
  const pieces: string[] = [];
  while (conversation && rest.length > CACHE_PIECE_CHARS) {
    // Never cut through a character made of two UTF-16 units.
    const end = isHighSurrogate(rest.charCodeAt(CACHE_PIECE_CHARS - 1)) ? CACHE_PIECE_CHARS - 1 : CACHE_PIECE_CHARS;
    pieces.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  pieces.forEach((text, index) => blocks.push({ text, cache: index === pieces.length - 1 }));
  if (rest) blocks.push({ text: rest, cache: false });
  return blocks;
}
