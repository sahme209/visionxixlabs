/**
 * Pulls the first complete JSON object out of a model reply. Pure, no IO.
 *
 * Claude called directly (own Anthropic key) has no JSON output mode in the
 * decision loop, so a reply can arrive as "I'll read that file first." plus a
 * fenced object. The reply is still accepted only when a whole object parses;
 * prose alone, arrays and partial objects stay malformed.
 */
export function firstJsonObjectText(reply: string): string | undefined {
  const text = reply.length > 262_144 ? reply.slice(0, 262_144) : reply;
  for (let start = text.indexOf("{"); start !== -1; start = text.indexOf("{", start + 1)) {
    const end = matchingBrace(text, start);
    if (end === -1) continue;
    const candidate = text.slice(start, end + 1);
    try {
      const value: unknown = JSON.parse(candidate);
      if (typeof value === "object" && value !== null && !Array.isArray(value)) return candidate;
    } catch { /* keep looking */ }
  }
  return undefined;
}

/** Index of the brace closing the object that opens at `start`, ignoring braces inside strings. */
function matchingBrace(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === "\"") inString = false;
    } else if (ch === "\"") inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return i;
  }
  return -1;
}
