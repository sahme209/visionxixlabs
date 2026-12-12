/**
 * What changed in a release: the commits and files between it and the release before it in the same environment
 * (or any other release of the app, such as the one a rollback goes back to), read from GitHub's compare.
 * Pure; safe in the browser. IO: hostingReleaseChangesStore.ts.
 *
 * Rules:
 * - Only commit titles (first line, 100 characters), authors, file names and line counts are kept; never code.
 * - Counts come from GitHub's own totals, so "and 40 more" is right even when the list is cut.
 * - Releases built from different repositories are never compared, and the same commit is "no code changed"
 *   without asking GitHub.
 * - When GitHub can't be asked or doesn't answer, what changed is "not known", never "nothing".
 */
import type { CommitCompare } from "@/lib/connectors/github/githubWriteClient";
import { commitTitle } from "./hostingCommitInfo";

export const SHOWN_COMMITS = 20;
export const SHOWN_FILES = 8;
/** GitHub lists at most this many files in a compare. */
export const GITHUB_FILE_CAP = 300;

export interface ChangeCommit { sha: string; title: string; author: string | null }
export interface ChangeFile { name: string; status: string; additions: number; deletions: number }
export type ChangesVerdict = "same" | "forward" | "back" | "diverged" | "first" | "other_repo" | "not_known";
export type NotKnownReason = "not_connected" | "no_answer" | "off";

export interface ReleaseChanges {
  verdict: ChangesVerdict;
  fromSha: string | null;
  toSha: string;
  /** Commits this release has that the other doesn't, newest first. */
  added: ChangeCommit[];
  addedCount: number;
  /** Commits the other release has that this one doesn't (a rollback or another line of history), newest first. */
  removed: ChangeCommit[];
  removedCount: number;
  files: { count: number; capped: boolean; additions: number; deletions: number; top: ChangeFile[] } | null;
  reason: NotKnownReason | null;
  sentence: string;
}

const short = (sha: string) => sha.slice(0, 7);
const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

function commitsOf(c: CommitCompare | null): ChangeCommit[] {
  if (!c) return [];
  return [...c.commits].reverse().slice(0, SHOWN_COMMITS).map((x) => ({ sha: x.sha, title: commitTitle(x.message), author: x.author }));
}

function filesOf(c: CommitCompare): ReleaseChanges["files"] {
  if (c.status === "identical") return null;
  const capped = c.files.length >= GITHUB_FILE_CAP;
  const top = [...c.files]
    .sort((a, b) => (b.additions + b.deletions) - (a.additions + a.deletions) || a.filename.localeCompare(b.filename))
    .slice(0, SHOWN_FILES)
    .map((f) => ({ name: f.filename, status: f.status, additions: f.additions, deletions: f.deletions }));
  return {
    count: c.files.length, capped, top,
    additions: c.files.reduce((s, f) => s + f.additions, 0),
    deletions: c.files.reduce((s, f) => s + f.deletions, 0),
  };
}

function filesText(f: ReleaseChanges["files"]): string {
  if (!f || f.count === 0) return "";
  return `, changing ${f.capped ? `${f.count}+ files` : plural(f.count, "file")} (+${f.additions.toLocaleString("en-US")} −${f.deletions.toLocaleString("en-US")})`;
}

const NOT_KNOWN_SENTENCE: Record<NotKnownReason, string> = {
  not_connected: "V19 can't read this repository on GitHub, so what changed is not known.",
  no_answer: "GitHub didn't answer in time, so what changed is not known.",
  off: "Reading what changed from GitHub is switched off.",
};

function base(fromSha: string | null, toSha: string): Omit<ReleaseChanges, "verdict" | "sentence" | "reason"> {
  return { fromSha, toSha, added: [], addedCount: 0, removed: [], removedCount: 0, files: null };
}

export function firstRelease(toSha: string, envName: string): ReleaseChanges {
  return { ...base(null, toSha), verdict: "first", reason: null, sentence: `The first release in ${envName}; nothing before it to compare with.` };
}

export function otherRepository(fromSha: string, toSha: string): ReleaseChanges {
  return { ...base(fromSha, toSha), verdict: "other_repo", reason: null, sentence: `Built from a different repository than ${short(fromSha)}, so the code can't be compared.` };
}

export function notKnown(fromSha: string, toSha: string, reason: NotKnownReason): ReleaseChanges {
  return { ...base(fromSha, toSha), verdict: "not_known", reason, sentence: NOT_KNOWN_SENTENCE[reason] };
}

export function sameCommit(sha: string): ReleaseChanges {
  return { ...base(sha, sha), verdict: "same", reason: null, sentence: `Same commit as ${short(sha)}: no code changed.` };
}

/**
 * The changes from `fromSha` to `toSha`, from GitHub's compare of from...to (`forward`) and, when `toSha` lacks some
 * of `fromSha`'s commits, the compare the other way (`reverse`, which lists those). A missing `forward` is not known.
 */
export function summarizeChanges(fromSha: string, toSha: string, forward: CommitCompare | null, reverse: CommitCompare | null): ReleaseChanges {
  if (fromSha === toSha) return sameCommit(toSha);
  if (!forward) return notKnown(fromSha, toSha, "no_answer");
  if (forward.status === "identical") return { ...sameCommit(fromSha), toSha };
  // GitHub lists no files when the head is only behind; the other way round has them, with added and removed lines swapped.
  const files = forward.status === "behind" && forward.files.length === 0 && reverse
    ? filesOf({ ...reverse, files: reverse.files.map((f) => ({ ...f, additions: f.deletions, deletions: f.additions, status: f.status === "added" ? "removed" : f.status === "removed" ? "added" : f.status })) })
    : filesOf(forward);
  const out = { ...base(fromSha, toSha), files, added: commitsOf(forward), addedCount: forward.aheadBy, removed: commitsOf(reverse), removedCount: forward.behindBy, reason: null };
  if (forward.status === "ahead") {
    return { ...out, verdict: "forward", sentence: `${plural(forward.aheadBy, "commit")} since ${short(fromSha)}${filesText(files)}.` };
  }
  if (forward.status === "behind") {
    return { ...out, verdict: "back", sentence: `Goes back ${plural(forward.behindBy, "commit")} from ${short(fromSha)}${filesText(files)}; those commits are not in this release.` };
  }
  return {
    ...out, verdict: "diverged",
    sentence: `A different line of history from ${short(fromSha)}: ${plural(forward.aheadBy, "commit")} it didn't have and ${plural(forward.behindBy, "commit")} left out${filesText(files)}.`,
  };
}

/**
 * One line for a rollback's confirmation, where "to" is the release being gone back to and "from" the one live
 * now: which commits leave and which come back. Null when nothing useful can be said.
 */
export function rollbackLine(c: ReleaseChanges): string | null {
  if (c.verdict === "same") return "Same commit as what's live: no code changes, only the image runs again.";
  if (c.verdict !== "back" && c.verdict !== "diverged") return null;
  const parts: string[] = [];
  if (c.removedCount > 0) parts.push(`takes out ${plural(c.removedCount, "commit")}`);
  if (c.addedCount > 0) parts.push(`brings back ${plural(c.addedCount, "commit")} not in what's live`);
  if (!parts.length) return null;
  const line = parts.join(" and ");
  return `${line[0]!.toUpperCase()}${line.slice(1)}.`;
}

/** GitHub's own page for the comparison, for an `owner/repo` name already checked by the server. */
export function compareUrl(repo: string, fromSha: string, toSha: string): string | null {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[0-9a-f]{40}$/.test(fromSha) || !/^[0-9a-f]{40}$/.test(toSha)) return null;
  return `https://github.com/${repo}/compare/${fromSha}...${toSha}`;
}
