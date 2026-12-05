/**
 * @-mentions in the Agent composer, like Cursor and Claude Code: type "@"
 * and pick a file from the selected repository. The path goes into the
 * request as text ("@src/app.ts") and the Agent reads that file before it
 * answers. Pure helpers; nothing here reads or sends a file.
 */

export interface MentionQuery { start: number; end: number; query: string }

/** The @token the caret is in, if any. "@" must start the text or follow whitespace. */
export function mentionAt(text: string, caret: number): MentionQuery | null {
  if (caret < 0 || caret > text.length) return null;
  let start = caret;
  while (start > 0 && !/\s/.test(text[start - 1])) start -= 1;
  if (text[start] !== "@") return null;
  const token = text.slice(start + 1, caret);
  if (token.length > 200 || token.includes("@")) return null;
  let end = caret;
  while (end < text.length && !/\s/.test(text[end])) end += 1;
  return { start, end, query: token };
}

/** Best matches first: file name prefix, then name contains, then path contains; shorter paths win ties. */
export function rankMentionFiles(paths: readonly string[], query: string, limit = 8): string[] {
  const q = query.toLowerCase();
  const scored: Array<{ path: string; score: number }> = [];
  for (const path of paths) {
    const lower = path.toLowerCase(), name = lower.slice(lower.lastIndexOf("/") + 1);
    const score = !q ? 3 : name.startsWith(q) ? 0 : name.includes(q) ? 1 : lower.includes(q) ? 2 : -1;
    if (score >= 0) scored.push({ path, score });
  }
  scored.sort((a, b) => a.score - b.score || a.path.length - b.path.length || a.path.localeCompare(b.path));
  return scored.slice(0, limit).map(entry => entry.path);
}

/** Replace the @token with "@path " and return the new text and caret. */
export function applyMention(text: string, mention: MentionQuery, path: string): { text: string; caret: number } {
  const inserted = `@${path} `;
  const after = text.slice(mention.end).replace(/^\s/, "");
  return { text: text.slice(0, mention.start) + inserted + after, caret: mention.start + inserted.length };
}
