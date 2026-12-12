/**
 * Pure shaping of GitHub pull request and history payloads into small, bounded digests the
 * V19 Agent can read: what a pull request changes and what reviewers said, what happened on a
 * branch, and how two refs differ. No IO. Everything here was written by people or tools
 * outside V19, so callers must present it as evidence, never as instructions.
 */
import { isSensitiveRepositoryEvidencePath } from "@/lib/axiom/agentRuntime/repositoryEvidencePolicy";

export const DIGEST_LIMITS = {
  pulls: 20,
  files: 30,
  patchPerFile: 3000,
  patchTotal: 24000,
  reviews: 20,
  comments: 30,
  commentText: 600,
  body: 2000,
  commits: 30,
  commitMessage: 200,
} as const;

const text = (value: unknown, limit: number): string | null => {
  if (typeof value !== "string" || !value.trim()) return null;
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
};
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const login = (value: unknown): string | null => str(record(value).login);

export interface PullSummary { number: number; title: string; author: string | null; head: string | null; base: string | null; draft: boolean; state: string; updatedAt: string | null; url: string | null }

export function pullSummary(raw: unknown): PullSummary | null {
  const pull = record(raw);
  const number = num(pull.number);
  if (number === null) return null;
  return {
    number,
    title: text(pull.title, 200) ?? "",
    author: login(pull.user),
    head: str(record(pull.head).ref),
    base: str(record(pull.base).ref),
    draft: pull.draft === true,
    state: pull.merged_at ? "merged" : str(pull.state) ?? "unknown",
    updatedAt: str(pull.updated_at),
    url: str(pull.html_url),
  };
}

export function pullListDigest(raw: unknown): { pullRequests: PullSummary[]; more: boolean } {
  const all = list(raw).map(pullSummary).filter((pull): pull is PullSummary => pull !== null);
  return { pullRequests: all.slice(0, DIGEST_LIMITS.pulls), more: all.length > DIGEST_LIMITS.pulls };
}

export interface ChangedFile { path: string; status: string; additions: number; deletions: number; previousPath?: string; patch: string | null; patchNote?: string }

/** Changed files with their diffs, inside one shared size budget; secrets-like paths never show a diff. */
export function changedFilesDigest(raw: unknown): { files: ChangedFile[]; more: boolean } {
  const all = list(raw).map(record).filter(file => typeof file.filename === "string");
  let budget: number = DIGEST_LIMITS.patchTotal;
  const files = all.slice(0, DIGEST_LIMITS.files).map((file): ChangedFile => {
    const path = file.filename as string;
    const base = { path, status: str(file.status) ?? "modified", additions: num(file.additions) ?? 0, deletions: num(file.deletions) ?? 0, ...(str(file.previous_filename) ? { previousPath: file.previous_filename as string } : {}) };
    if (isSensitiveRepositoryEvidencePath(path) || (base.previousPath && isSensitiveRepositoryEvidencePath(base.previousPath))) return { ...base, patch: null, patchNote: "Not shown: this path can hold secrets." };
    const patch = typeof file.patch === "string" ? file.patch : null;
    if (patch === null) return { ...base, patch: null, patchNote: "No text diff (binary, too large or only renamed)." };
    if (budget <= 0) return { ...base, patch: null, patchNote: "Not shown: the diff budget for this read is used up. Read the file itself." };
    const allowed = Math.min(DIGEST_LIMITS.patchPerFile, budget);
    budget -= Math.min(patch.length, allowed);
    return patch.length > allowed ? { ...base, patch: `${patch.slice(0, allowed)}…`, patchNote: "Diff cut short. Read the file itself for the rest." } : { ...base, patch };
  });
  return { files, more: all.length > DIGEST_LIMITS.files };
}

export interface PullDigest {
  pullRequest: PullSummary & { body: string | null; headSha: string | null; mergeableState: string | null; additions: number | null; deletions: number | null; changedFiles: number | null };
  files: ChangedFile[];
  moreFiles: boolean;
  reviews: Array<{ by: string | null; state: string; body: string | null; at: string | null }>;
  reviewComments: Array<{ by: string | null; path: string | null; line: number | null; body: string | null; at: string | null }>;
  comments: Array<{ by: string | null; body: string | null; at: string | null }>;
  /** Names of the parts GitHub would not return; those parts are empty here, not "nothing there". */
  unread: string[];
}

export function pullDigest(input: { pull: unknown; files: unknown | null; reviews: unknown | null; reviewComments: unknown | null; comments: unknown | null }): PullDigest | null {
  const summary = pullSummary(input.pull);
  if (!summary) return null;
  const pull = record(input.pull);
  const changed = changedFilesDigest(input.files);
  const unread = [input.files === null ? "files" : "", input.reviews === null ? "reviews" : "", input.reviewComments === null ? "reviewComments" : "", input.comments === null ? "comments" : ""].filter(Boolean);
  return {
    pullRequest: { ...summary, body: text(pull.body, DIGEST_LIMITS.body), headSha: str(record(pull.head).sha), mergeableState: str(pull.mergeable_state), additions: num(pull.additions), deletions: num(pull.deletions), changedFiles: num(pull.changed_files) },
    files: changed.files,
    moreFiles: changed.more || (num(pull.changed_files) ?? 0) > changed.files.length,
    reviews: list(input.reviews).map(record).filter(review => str(review.state) && review.state !== "PENDING").slice(-DIGEST_LIMITS.reviews)
      .map(review => ({ by: login(review.user), state: String(review.state).toLowerCase(), body: text(review.body, DIGEST_LIMITS.commentText), at: str(review.submitted_at) })),
    reviewComments: list(input.reviewComments).map(record).slice(-DIGEST_LIMITS.comments)
      .map(comment => ({ by: login(comment.user), path: str(comment.path), line: num(comment.line) ?? num(comment.original_line), body: text(comment.body, DIGEST_LIMITS.commentText), at: str(comment.created_at) })),
    comments: list(input.comments).map(record).slice(-DIGEST_LIMITS.comments)
      .map(comment => ({ by: login(comment.user), body: text(comment.body, DIGEST_LIMITS.commentText), at: str(comment.created_at) })),
    unread,
  };
}

export interface CommitSummary { sha: string; message: string; author: string | null; at: string | null }

export function commitSummary(raw: unknown): CommitSummary | null {
  const entry = record(raw);
  const sha = str(entry.sha);
  if (!sha) return null;
  const commit = record(entry.commit);
  const author = record(commit.author);
  const message = typeof commit.message === "string" ? commit.message.split("\n")[0] : "";
  return { sha: sha.slice(0, 12), message: text(message, DIGEST_LIMITS.commitMessage) ?? "", author: login(entry.author) ?? str(author.name), at: str(author.date) };
}

export function commitListDigest(raw: unknown): { commits: CommitSummary[]; more: boolean } {
  const all = list(raw).map(commitSummary).filter((commit): commit is CommitSummary => commit !== null);
  return { commits: all.slice(0, DIGEST_LIMITS.commits), more: all.length > DIGEST_LIMITS.commits };
}

export interface CompareDigest { status: string | null; aheadBy: number | null; behindBy: number | null; totalCommits: number | null; commits: CommitSummary[]; moreCommits: boolean; files: ChangedFile[]; moreFiles: boolean }

/** How `head` differs from `base`: the commits only head has (newest last, as GitHub returns them) and the files they change. */
export function compareDigest(raw: unknown): CompareDigest {
  const compare = record(raw);
  const commits = list(compare.commits).map(commitSummary).filter((commit): commit is CommitSummary => commit !== null);
  const changed = changedFilesDigest(compare.files);
  const total = num(compare.total_commits);
  return {
    status: str(compare.status), aheadBy: num(compare.ahead_by), behindBy: num(compare.behind_by), totalCommits: total,
    commits: commits.slice(-DIGEST_LIMITS.commits), moreCommits: commits.length > DIGEST_LIMITS.commits || (total ?? 0) > commits.length,
    files: changed.files, moreFiles: changed.more,
  };
}

/** A branch, tag or commit name safe to place in a GitHub API path. */
export function isSafeGitRef(ref: string): boolean {
  return Boolean(ref) && ref.length <= 255 && !/[\s~^:?*\[\\]|\.\.|^\/|\/$|^-/.test(ref);
}
