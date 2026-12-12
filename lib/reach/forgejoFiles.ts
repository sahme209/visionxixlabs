/**
 * Pure helpers for reading a V19 Code (Forgejo) change in Reach. V19 Code's compare call lists commits, not
 * files, so the changed files are gathered from each commit in order. No I/O here.
 */

/** Past this many commits since the live commit, Reach says it did not list every file instead of guessing. */
export const FORGEJO_MAX_COMMITS = 40;

export interface ForgejoCommitFiles { parents: number; files: Array<{ path: string; status: string }> }
export interface NetFile { path: string; status: "added" | "modified" | "removed" }

/**
 * The files a run of commits changes, oldest commit first. Merge commits are left out: what they bring from
 * the branch being merged is either in the listed commits already or in the live commit. A file added and
 * then removed inside the run never reaches the live commit, so it is dropped.
 */
export function netChangedFiles(commits: readonly ForgejoCommitFiles[]): NetFile[] {
  const first = new Map<string, string>(); const last = new Map<string, string>();
  for (const c of commits) {
    if (c.parents > 1) continue;
    for (const f of c.files) {
      const s = f.status.toLowerCase();
      if (!first.has(f.path)) first.set(f.path, s);
      last.set(f.path, s);
    }
  }
  const out: NetFile[] = [];
  for (const [path, start] of first) {
    const end = last.get(path) ?? start;
    const gone = end === "removed" || end === "deleted";
    if (start === "added" && gone) continue;
    out.push({ path, status: start === "added" ? "added" : gone ? "removed" : "modified" });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * A unified-diff-like text for the Undo check, built from the file at both commits: lines only in the new
 * text are added, lines only in the old are removed. Good enough to read what a migration adds; not a real diff.
 */
export function linePatch(before: string | null, after: string): string {
  const old = new Set((before ?? "").split("\n"));
  const now = new Set(after.split("\n"));
  const removed = before === null ? [] : before.split("\n").filter((l) => !now.has(l)).map((l) => `-${l}`);
  const added = after.split("\n").filter((l) => !old.has(l) || before === null).map((l) => `+${l}`);
  return [...removed, ...added].join("\n");
}
