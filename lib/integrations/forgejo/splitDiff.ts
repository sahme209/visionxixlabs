import type { DiffLine } from "./unifiedDiff";

/**
 * Side-by-side diff layout and in-line change marks. Pure.
 *
 * A run of removed lines followed by a run of added lines is paired line by
 * line (the first removed with the first added, and so on), like GitHub's
 * split view; unchanged lines sit on both sides; leftover lines have an empty
 * other side.
 */

export type SplitRow =
  | { kind: "pair"; left: number | null; right: number | null }
  | { kind: "meta"; index: number };

/** Rows of a split view as indexes into `lines`. */
export function splitRows(lines: ReadonlyArray<Pick<DiffLine, "kind">>): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const kind = lines[i].kind;
    if (kind === "meta") { rows.push({ kind: "meta", index: i }); i += 1; continue; }
    if (kind === "context") { rows.push({ kind: "pair", left: i, right: i }); i += 1; continue; }
    const dels: number[] = [];
    const adds: number[] = [];
    while (i < lines.length && lines[i].kind === "del") dels.push(i++);
    while (i < lines.length && lines[i].kind === "add") adds.push(i++);
    for (let k = 0; k < Math.max(dels.length, adds.length); k += 1) rows.push({ kind: "pair", left: dels[k] ?? null, right: adds[k] ?? null });
  }
  return rows;
}

/**
 * For each removed line paired with an added line, the [start, end) span that
 * actually changed in each (common start and end trimmed). Lines with nothing
 * in common, or changed almost entirely, get no span so the whole line reads
 * as changed.
 */
export function changedSpans(lines: ReadonlyArray<Pick<DiffLine, "kind" | "text">>): Map<number, [number, number]> {
  const spans = new Map<number, [number, number]>();
  for (const row of splitRows(lines)) {
    if (row.kind !== "pair" || row.left === null || row.right === null || row.left === row.right) continue;
    const a = lines[row.left].text;
    const b = lines[row.right].text;
    if (a === b || a.length > 1000 || b.length > 1000) continue;
    let prefix = 0;
    while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
    let suffix = 0;
    while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix += 1;
    // Snap to whole words, so "Node 20" → "Node 22" marks "20" and "22", not just the last digit.
    const word = /[\p{L}\p{N}_]/u;
    while (prefix > 0 && word.test(a[prefix - 1]) && (word.test(a[prefix]) || word.test(b[prefix]))) prefix -= 1;
    while (suffix > 0 && word.test(a[a.length - suffix]) && (word.test(a[a.length - 1 - suffix]) || word.test(b[b.length - 1 - suffix]))) suffix -= 1;
    const common = prefix + suffix;
    // Mostly rewritten: marking a span would just be noise.
    if (common < 3 || common < Math.min(a.length, b.length) * 0.3) continue;
    spans.set(row.left, [prefix, a.length - suffix]);
    spans.set(row.right, [prefix, b.length - suffix]);
  }
  return spans;
}

/** Splits highlighted tokens so the characters in `span` are flagged `changed`. */
export function markSpan<T extends { text: string }>(tokens: T[], span: [number, number] | undefined): Array<T & { changed?: boolean }> {
  if (!span || span[0] >= span[1]) return tokens;
  const out: Array<T & { changed?: boolean }> = [];
  let at = 0;
  for (const token of tokens) {
    const end = at + token.text.length;
    const cuts = [at, Math.min(Math.max(span[0], at), end), Math.min(Math.max(span[1], at), end), end];
    for (let k = 0; k < 3; k += 1) {
      if (cuts[k + 1] > cuts[k]) out.push({ ...token, text: token.text.slice(cuts[k] - at, cuts[k + 1] - at), ...(k === 1 ? { changed: true } : {}) });
    }
    at = end;
  }
  return out;
}
