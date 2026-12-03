/**
 * Suggested changes in V19 Code review comments. Pure: shared by the
 * server (applying one) and the pages (showing one).
 *
 * A reviewer writes a fenced block tagged `suggestion` in a comment on a
 * line of the new file; its contents replace that line. An empty block
 * suggests deleting the line.
 */

export interface ParsedSuggestion {
  /** Markdown before the block. */
  before: string;
  /** The replacement lines (may be empty: delete the line). */
  lines: string[];
  /** Markdown after the block. */
  after: string;
}

const BLOCK = /(^|\n)(`{3,}|~{3,})[ \t]*suggestion[ \t]*\r?\n((?:[\s\S]*?\r?\n)?)\2[ \t]*(?=\r?\n|$)/;

/** The first suggestion block in a comment, or null when there isn't one. */
export function parseSuggestion(body: string): ParsedSuggestion | null {
  const match = BLOCK.exec(body);
  if (!match) return null;
  const start = match.index + match[1].length;
  const end = match.index + match[0].length;
  const inner = match[3].replace(/\r/g, "");
  const lines = inner === "" ? [] : inner.replace(/\n$/, "").split("\n");
  return { before: body.slice(0, start).trim(), lines, after: body.slice(end).trim() };
}

/** The text of a suggestion block a reviewer can start from: the current line, ready to edit. */
export function suggestionTemplate(lineText: string): string {
  const fence = /```/.test(lineText) ? "~~~" : "```";
  return `${fence}suggestion\n${lineText}\n${fence}`;
}

/**
 * `text` with line `line` (1-based) replaced by `replacement`. Keeps the
 * file's line endings and its final newline. Null when the line doesn't
 * exist.
 */
export function applySuggestionToText(text: string, line: number, replacement: readonly string[]): string | null {
  if (!Number.isInteger(line) || line < 1) return null;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const endsWithNewline = text.endsWith("\n");
  const body = endsWithNewline ? text.slice(0, text.endsWith("\r\n") ? -2 : -1) : text;
  const lines = body === "" ? [] : body.split(/\r?\n/);
  if (line > lines.length) return null;
  lines.splice(line - 1, 1, ...replacement);
  if (lines.length === 0) return "";
  return lines.join(eol) + (endsWithNewline ? eol : "");
}

/** One line of a file's text (1-based), or null when it doesn't exist. */
export function lineOf(text: string, line: number): string | null {
  if (!Number.isInteger(line) || line < 1) return null;
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
  return line <= lines.length ? lines[line - 1] : null;
}
