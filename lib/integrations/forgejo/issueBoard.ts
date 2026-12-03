/**
 * The issue board in V19 Code. Pure: says which column an issue is in.
 *
 * The server has no projects API, so the board keeps its state on the
 * issues themselves: a `status/…` label for the column, the issue's open or
 * closed state for Done. That way the board also reads correctly on the
 * server, in the API and in any other tool. Issues nobody has placed move
 * on their own: an open pull request that mentions the issue puts it in
 * review.
 */

export type BoardColumn = "todo" | "in_progress" | "in_review" | "done";

export const BOARD_COLUMNS: ReadonlyArray<{ id: BoardColumn; title: string; label: string | null; color: string; hint: string }> = [
  { id: "todo", title: "To do", label: "status/to-do", color: "6b7280", hint: "Open issues nobody has started." },
  { id: "in_progress", title: "In progress", label: "status/in-progress", color: "0ea5e9", hint: "Someone is working on it." },
  { id: "in_review", title: "In review", label: "status/in-review", color: "a855f7", hint: "A pull request for it is open." },
  { id: "done", title: "Done", label: null, color: "10b981", hint: "Closed issues." },
];

export const STATUS_PREFIX = "status/";

/** The column an issue sits in, and whether V19 put it there (no status label set by a person). */
export function boardColumn(issue: { state: "open" | "closed"; labels: ReadonlyArray<{ name: string }> }, hasOpenPull: boolean): { column: BoardColumn; automatic: boolean } {
  if (issue.state === "closed") return { column: "done", automatic: false };
  const names = issue.labels.map((label) => label.name.toLowerCase());
  for (const column of BOARD_COLUMNS) if (column.label && names.includes(column.label)) return { column: column.id, automatic: false };
  return { column: hasOpenPull ? "in_review" : "todo", automatic: true };
}

/** Issue numbers a pull request's title or description refers to ("#12", "fixes #12"). */
export function referencedIssues(text: string): number[] {
  const found = new Set<number>();
  for (const match of text.matchAll(/(?:^|[^\w/&])#(\d{1,7})\b/g)) found.add(Number(match[1]));
  return [...found];
}

/** The issue's labels after moving it to `column`: other status labels removed, the column's added. */
export function labelsForColumn(current: readonly string[], column: BoardColumn): string[] {
  const kept = current.filter((name) => !name.toLowerCase().startsWith(STATUS_PREFIX));
  const label = BOARD_COLUMNS.find((row) => row.id === column)?.label;
  return label ? [...kept, label] : kept;
}
