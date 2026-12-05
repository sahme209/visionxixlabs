/**
 * Line blame computed from a file's history, for servers without a blame
 * API (Gitea / Forgejo). Pure: given the file's versions newest first, says
 * which commit last changed each line of the newest version.
 */

export interface BlameVersion<C> {
  commit: C;
  /** The file's text at that commit, or null when it didn't exist or couldn't be read there. */
  text: string | null;
}

export interface BlameLine<C> {
  line: number;
  text: string;
  /** The commit that last changed this line, or null when it is older than the history read. */
  commit: C | null;
}

export interface BlameResult<C> {
  lines: Array<BlameLine<C>>;
  /** True when some lines are older than the versions read. */
  truncated: boolean;
}

export function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Above this many cells the exact LCS is skipped for unique-line anchoring. */
const MAX_LCS_CELLS = 4_000_000;

/**
 * Pairs of equal lines (index in `a`, index in `b`) in increasing order:
 * a longest common subsequence for ordinary sizes, unique-line anchors
 * (patience style) for very large changed regions.
 */
export function matchLines(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) { pairs.push([start, start]); start += 1; }
  let endA = a.length;
  let endB = b.length;
  const tail: Array<[number, number]> = [];
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; tail.push([endA, endB]); }
  const n = endA - start;
  const m = endB - start;
  if (n > 0 && m > 0) {
    if (n * m <= MAX_LCS_CELLS) pairs.push(...lcs(a, b, start, endA, start, endB));
    else pairs.push(...uniqueAnchors(a, b, start, endA, start, endB));
  }
  tail.reverse();
  return pairs.concat(tail);
}

function lcs(a: readonly string[], b: readonly string[], a0: number, a1: number, b0: number, b1: number): Array<[number, number]> {
  const n = a1 - a0;
  const m = b1 - b0;
  // Suffix lengths, row-major, (n+1) x (m+1), in 32-bit cells.
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[a0 + i] === b[b0 + j]
        ? table[(i + 1) * width + j + 1] + 1
        : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const out: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[a0 + i] === b[b0 + j]) { out.push([a0 + i, b0 + j]); i += 1; j += 1; }
    else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i += 1;
    else j += 1;
  }
  return out;
}

function uniqueAnchors(a: readonly string[], b: readonly string[], a0: number, a1: number, b0: number, b1: number): Array<[number, number]> {
  const count = new Map<string, { a: number; b: number; ia: number; ib: number }>();
  for (let i = a0; i < a1; i += 1) { const row = count.get(a[i]) ?? { a: 0, b: 0, ia: i, ib: -1 }; row.a += 1; row.ia = i; count.set(a[i], row); }
  for (let j = b0; j < b1; j += 1) { const row = count.get(b[j]); if (row) { row.b += 1; row.ib = j; } }
  const candidates = [...count.values()].filter((row) => row.a === 1 && row.b === 1).map((row) => [row.ia, row.ib] as [number, number]).sort((x, y) => x[0] - y[0]);
  // Longest increasing run of b-indexes (patience sorting).
  const tails: number[] = [];
  const prev = new Array<number>(candidates.length).fill(-1);
  candidates.forEach(([, jb], k) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (candidates[tails[mid]][1] < jb) lo = mid + 1; else hi = mid; }
    if (lo > 0) prev[k] = tails[lo - 1];
    tails[lo] = k;
  });
  const out: Array<[number, number]> = [];
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) out.push(candidates[k]);
  return out.reverse();
}

/**
 * Walks the versions from newest to oldest. A line that is unchanged
 * between a version and the one before it is carried back; a line that
 * first appears in a version is blamed on that version's commit. Lines
 * still present in the oldest version read are blamed on it only when it
 * is the file's first version (`complete`); otherwise they are older than
 * what was read.
 */
export function computeBlame<C>(versions: ReadonlyArray<BlameVersion<C>>, complete: boolean): BlameResult<C> {
  const newest = versions[0];
  if (!newest || newest.text === null) return { lines: [], truncated: false };
  const lines = splitLines(newest.text);
  const owner: Array<C | null> = new Array(lines.length).fill(null);
  // For each newest line still being traced: its index in the current version.
  let tracing = lines.map((_, index) => ({ newestIndex: index, at: index }));
  let current = lines;
  for (let k = 0; k < versions.length && tracing.length > 0; k += 1) {
    const older = versions[k + 1];
    if (!older || older.text === null) {
      // The file didn't exist before this version (or history ends here).
      const isFirst = !older ? complete : true;
      if (isFirst) for (const row of tracing) owner[row.newestIndex] = versions[k].commit;
      tracing = isFirst ? [] : tracing;
      break;
    }
    const olderLines = splitLines(older.text);
    const map = new Map<number, number>();
    for (const [i, j] of matchLines(current, olderLines)) map.set(i, j);
    const still: typeof tracing = [];
    for (const row of tracing) {
      const j = map.get(row.at);
      if (j === undefined) owner[row.newestIndex] = versions[k].commit;
      else still.push({ newestIndex: row.newestIndex, at: j });
    }
    tracing = still;
    current = olderLines;
  }
  return {
    lines: lines.map((text, index) => ({ line: index + 1, text, commit: owner[index] })),
    truncated: owner.some((commit) => commit === null),
  };
}
