/**
 * Deleting files inside commit_github_files. A file entry `{ "path": "...", "delete": true }`
 * removes that file in the same atomic commit; a rename is a delete of the old path plus the
 * new path with its contents. Deletes are normalised to `content: ""` so every place that shows
 * a proposed file (approval cards, the build workspace) shows the whole file as removed. Pure.
 */
export const MAX_COMMIT_FILES = 20;

export const isDeleteEntry = (value: unknown): boolean =>
  typeof value === "object" && value !== null && (value as Record<string, unknown>).delete === true;

/** 2 to 20 files, or a single file when that one file is being deleted. */
export function commitFileCountOk(files: readonly unknown[]): boolean {
  return files.length <= MAX_COMMIT_FILES && (files.length >= 2 || (files.length === 1 && isDeleteEntry(files[0])));
}

/** A delete carries no contents or edits; normalise it to empty contents. Null when malformed. */
export function normalizeDeleteEntry(value: Record<string, unknown>): Record<string, unknown> | null {
  if (value.delete === undefined) return value;
  if (value.delete !== true || value.edits !== undefined || (value.content !== undefined && value.content !== "")) return null;
  return { ...value, content: "" };
}
