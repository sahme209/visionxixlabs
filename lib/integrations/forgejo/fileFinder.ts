/**
 * "Go to file": fuzzy-matches a typed query against every path in a
 * repository. Letters must appear in order; matches in the file name, at
 * word starts and in a row score higher. Pure and fast enough for a few
 * thousand paths on each keystroke.
 */

export interface FileMatch {
  path: string;
  score: number;
  /** Character positions in `path` that matched, for highlighting. */
  positions: number[];
}

const BOUNDARY = /[/._\-\s]/;

/** Scores one path; null when the query letters don't all appear in order. */
export function scorePath(query: string, path: string): FileMatch | null {
  const q = query.trim().toLowerCase().replace(/\s+/g, "");
  if (!q) return { path, score: 0, positions: [] };
  const lower = path.toLowerCase();
  const nameStart = path.lastIndexOf("/") + 1;

  // Exact substring in the file name wins outright.
  const inName = lower.indexOf(q, nameStart);
  if (inName >= 0) {
    const positions = Array.from({ length: q.length }, (_, index) => inName + index);
    return { path, score: 1000 + (inName === nameStart ? 200 : 0) - path.length / 100 - (lower.length - nameStart - q.length), positions };
  }

  const positions: number[] = [];
  let score = 0;
  let from = 0;
  let previous = -2;
  for (const char of q) {
    const at = lower.indexOf(char, from);
    if (at < 0) return null;
    positions.push(at);
    let points = 1;
    if (at === previous + 1) points += 5;
    if (at === 0 || BOUNDARY.test(path[at - 1] ?? "")) points += 8;
    if (at >= nameStart) points += 3;
    score += points;
    previous = at;
    from = at + 1;
  }
  // Shorter, tighter matches first.
  score -= (positions[positions.length - 1] - positions[0]) / 10;
  score -= path.length / 100;
  return { path, score, positions };
}

export function findFiles(query: string, paths: readonly string[], limit = 50): FileMatch[] {
  const matches: FileMatch[] = [];
  for (const path of paths) {
    const match = scorePath(query, path);
    if (match) matches.push(match);
  }
  if (!query.trim()) return matches.slice(0, limit);
  return matches.sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path)).slice(0, limit);
}
