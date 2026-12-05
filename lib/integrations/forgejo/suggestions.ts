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
 * `text` with lines `startLine`..`line` (1-based, default just `line`)
 * replaced by `replacement`. Keeps the file's line endings and its final
 * newline. Null when a line doesn't exist.
 */
export function applySuggestionToText(text: string, line: number, replacement: readonly string[], startLine = line): string | null {
  if (!Number.isInteger(line) || !Number.isInteger(startLine) || startLine < 1 || startLine > line) return null;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const endsWithNewline = text.endsWith("\n");
  const body = endsWithNewline ? text.slice(0, text.endsWith("\r\n") ? -2 : -1) : text;
  const lines = body === "" ? [] : body.split(/\r?\n/);
  if (line > lines.length) return null;
  lines.splice(startLine - 1, line - startLine + 1, ...replacement);
  if (lines.length === 0) return "";
  return lines.join(eol) + (endsWithNewline ? eol : "");
}

/** One line of a file's text (1-based), or null when it doesn't exist. */
export function lineOf(text: string, line: number): string | null {
  if (!Number.isInteger(line) || line < 1) return null;
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
  return line <= lines.length ? lines[line - 1] : null;
}

/** Lines `start`..`end` of a file's text (1-based, inclusive), or null when they don't all exist. */
export function linesOf(text: string, start: number, end: number): string[] | null {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) return null;
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
  return end <= lines.length ? lines.slice(start - 1, end) : null;
}

/** Longest range a comment can cover. */
export const MAX_RANGE_LINES = 100;

/**
 * A fingerprint of some lines' text (FNV-1a, two seeds, 16 hex digits), so
 * a comment on a range can tell later whether those lines still read the
 * same. Change detection only, not security.
 */
export function rangeFingerprint(lines: readonly string[]): string {
  const text = lines.join("\n");
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ code, 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

const RANGE_MARK = /^<!-- v19-range:(\d{1,7})-(\d{1,7}):([0-9a-f]{16}) -->\n?/;

/** The hidden note V19 puts at the start of a comment on lines `start`..`end`. */
export function rangeMarker(start: number, end: number, lines: readonly string[]): string {
  return `<!-- v19-range:${start}-${end}:${rangeFingerprint(lines)} -->\n`;
}

/**
 * A range comment's lines and fingerprint, and its text without the note;
 * null (with the text unchanged) for a one-line comment.
 */
export function parseRange(body: string): { range: { start: number; end: number; fingerprint: string } | null; body: string } {
  const match = RANGE_MARK.exec(body);
  if (!match) return { range: null, body };
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (start < 1 || end <= start || end - start + 1 > MAX_RANGE_LINES) return { range: null, body: body.slice(match[0].length) };
  return { range: { start, end, fingerprint: match[3] }, body: body.slice(match[0].length) };
}

/**
 * Where a suggestion applies in `text`: its first and last line. For a
 * range, the lines must still read what the reviewer saw. Null when the
 * comment's lines changed.
 */
export function suggestionTarget(text: string, body: string, line: number, lineText: string | null, commitMatches: boolean): { start: number; end: number; current: string[] } | null {
  const marker = parseRange(viaBody(body)).range;
  const current = lineOf(text, line);
  if (current === null || (lineText !== null ? current !== lineText : !commitMatches)) return null;
  if (!marker) return { start: line, end: line, current: [current] };
  if (marker.end !== line) return null;
  const lines = linesOf(text, marker.start, marker.end);
  if (!lines || rangeFingerprint(lines) !== marker.fingerprint) return null;
  return { start: marker.start, end: marker.end, current: lines };
}

/** A comment's text after V19's "**Name** (via V19):" heading, when it has one. */
export function viaBody(body: string): string {
  const via = /^\*\*(.{1,120}?)\*\* \(via V19\):\n\n/.exec(body);
  return via ? body.slice(via[0].length) : body;
}
