/**
 * Exact-text file edits for Agent repository writes. Pure kernel, no I/O.
 *
 * A model step can only write a few thousand tokens, so rewriting a whole
 * file is impossible for most real source files. Instead the Agent may send
 * `edits: [{ oldText, newText }]` for an existing file, like Claude Code's
 * Edit tool. Each oldText must appear exactly once in the current file (or
 * in the result of the previous edits), so an edit can never land in the
 * wrong place. The expanded full content then goes through the normal commit
 * path unchanged: review snapshots, Build mode rules and approvals all see a
 * complete file, exactly as before.
 */

export const MAX_EDITS_PER_FILE = 20;
export const MAX_EDIT_TEXT_CHARS = 20_000;

export interface FileTextEdit {
  oldText: string;
  newText: string;
}

export type ApplyEditsResult =
  | { ok: true; content: string }
  | { ok: false; error: FileEditError; editIndex?: number };

export type FileEditError =
  | "edits_invalid"
  | "edit_old_text_not_found"
  | "edit_old_text_not_unique"
  | "edit_no_change";

/** Validates the model-supplied edits array. Returns null when the shape is wrong. */
export function parseFileEdits(value: unknown): FileTextEdit[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_EDITS_PER_FILE) return null;
  const out: FileTextEdit[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") return null;
    const { oldText, newText } = raw as Record<string, unknown>;
    if (typeof oldText !== "string" || typeof newText !== "string") return null;
    if (oldText.length === 0 || oldText.length > MAX_EDIT_TEXT_CHARS || newText.length > MAX_EDIT_TEXT_CHARS) return null;
    out.push({ oldText, newText });
  }
  return out;
}

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return count;
    count++;
    if (count > 1) return count;
    from = at + needle.length;
  }
}

/** Applies edits in order. Each oldText must match exactly once at the time it is applied. */
export function applyFileEdits(content: string, edits: readonly FileTextEdit[]): ApplyEditsResult {
  let current = content;
  for (let i = 0; i < edits.length; i++) {
    const { oldText, newText } = edits[i];
    const found = countOccurrences(current, oldText);
    if (found === 0) return { ok: false, error: "edit_old_text_not_found", editIndex: i };
    if (found > 1) return { ok: false, error: "edit_old_text_not_unique", editIndex: i };
    const at = current.indexOf(oldText);
    current = current.slice(0, at) + newText + current.slice(at + oldText.length);
  }
  if (current === content) return { ok: false, error: "edit_no_change" };
  return { ok: true, content: current };
}

/** Plain-English explanation the model sees when an edit cannot be applied, so it can retry. */
export function describeFileEditError(path: string, error: FileEditError | "file_read_failed", editIndex?: number, detail?: string): string {
  const which = editIndex === undefined ? "" : ` (edit ${editIndex + 1})`;
  switch (error) {
    case "edits_invalid":
      return `Edits for ${path} were not valid: send 1 to ${MAX_EDITS_PER_FILE} objects of { "oldText", "newText" }, each oldText non-empty.`;
    case "edit_old_text_not_found":
      return `oldText${which} was not found in ${path}. Read the file again with read_github_file and copy the exact text, including whitespace.`;
    case "edit_old_text_not_unique":
      return `oldText${which} appears more than once in ${path}. Include more surrounding lines so it matches exactly one place.`;
    case "edit_no_change":
      return `The edits for ${path} did not change the file.`;
    case "file_read_failed":
      return `Could not read ${path} to apply edits${detail ? `: ${detail}` : ""}. For a new file, send "content" instead of "edits".`;
  }
}

/** Lines startLine..endLine (1-based, inclusive), for partial reads of large files. Text is unchanged so it can be copied into oldText. */
export function sliceFileLines(content: string, startLine: number, endLine: number): { text: string; startLine: number; endLine: number; totalLines: number } {
  const lines = content.split("\n");
  const totalLines = lines.length;
  const start = Math.max(1, Math.min(Math.floor(startLine), totalLines));
  const end = Math.max(start, Math.min(Math.floor(endLine), totalLines));
  return { text: lines.slice(start - 1, end).join("\n"), startLine: start, endLine: end, totalLines };
}
