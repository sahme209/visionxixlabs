import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import type { ForgejoCredential } from "./forgejoServer";
import { COMMIT_SHA, createForgejoApi, forgejoErrorCode, SEGMENT, type ForgejoApiOptions } from "./forgejoApi";
import { OPEN_PULLS_LIMIT } from "./pullStacks";
import type { CommitVerification } from "./historyRules";
import { armoredKeyIds } from "./openpgpKeyIds";
import type { TagProtection } from "./releaseTagRule";

/**
 * Reads and acts on one repository of the workspace's V19 Code server
 * (Forgejo / Gitea) for the cockpit's Code pages: repository, branches,
 * files, commits, pull requests, diffs, reviews, comments and merging.
 *
 * Writes (comments, line comments, opening pull requests and issues, issue
 * state and labels, applying a suggested change, merging) are made with
 * V19's token and recorded with the V19 user's name. Every read is bounded.
 */

export const MAX_FILE_BYTES = 512 * 1024;
export const MAX_DIFF_BYTES = 3 * 1024 * 1024;
export const PULLS_PER_PAGE = 25;
/** Most paths "Go to file" indexes, and the page size it reads them in. */
export const MAX_FILE_INDEX = 5000;
const FILE_INDEX_PAGE = 1000;

const userSchema = z.object({ login: z.string().min(1).max(255), email: z.string().max(320).nullish(), full_name: z.string().max(255).nullish(), avatar_url: z.string().max(2048).nullish() }).passthrough();

const repoSchema = z.object({
  name: z.string().max(255),
  full_name: z.string().max(512),
  description: z.string().max(4096).nullish(),
  private: z.boolean().nullish(),
  fork: z.boolean().nullish(),
  mirror: z.boolean().nullish(),
  archived: z.boolean().nullish(),
  default_branch: z.string().max(255).nullish(),
  stars_count: z.number().int().nullish(),
  forks_count: z.number().int().nullish(),
  open_issues_count: z.number().int().nullish(),
  open_pr_counter: z.number().int().nullish(),
  size: z.number().nullish(),
  updated_at: z.string().max(64).nullish(),
  html_url: z.string().max(2048),
  clone_url: z.string().max(2048).nullish(),
  allow_merge_commits: z.boolean().nullish(),
  allow_rebase: z.boolean().nullish(),
  allow_squash_merge: z.boolean().nullish(),
  allow_rebase_update: z.boolean().nullish(),
}).passthrough();

const branchSchema = z.object({
  name: z.string().min(1).max(255),
  protected: z.boolean().nullish(),
  commit: z.object({ id: z.string().max(64).nullish(), message: z.string().max(65_536).nullish(), timestamp: z.string().max(64).nullish() }).passthrough().nullish(),
}).passthrough();

const entrySchema = z.object({
  name: z.string().max(1024),
  path: z.string().max(4096),
  type: z.string().max(40),
  size: z.number().nullish(),
  sha: z.string().max(64).nullish(),
  last_commit_sha: z.string().max(64).nullish(),
  last_committer_date: z.string().max(40).nullish(),
}).passthrough();

const fileSchema = entrySchema.extend({
  encoding: z.string().max(40).nullish(),
  content: z.string().max(Math.ceil(MAX_FILE_BYTES * 1.4) + 1024).nullish(),
});

const commitSchema = z.object({
  sha: z.string().regex(COMMIT_SHA),
  html_url: z.string().max(2048).nullish(),
  commit: z.object({
    message: z.string().max(65_536),
    author: z.object({ name: z.string().max(255).nullish(), date: z.string().max(64).nullish() }).passthrough().nullish(),
  }).passthrough(),
  author: userSchema.nullish(),
  parents: z.array(z.object({ sha: z.string().max(64) }).passthrough()).max(64).nullish(),
}).passthrough();

const verificationSchema = z.object({
  verified: z.boolean().nullish(),
  reason: z.string().max(500).nullish(),
  signer: z.object({ name: z.string().max(255).nullish(), email: z.string().max(255).nullish(), username: z.string().max(255).nullish() }).passthrough().nullish(),
}).passthrough();

/** The server's signature check with the signer's and the committer's identities, so V19 can tell a key used by someone else. */
function toVerification(
  v: z.infer<typeof verificationSchema> | null | undefined,
  committer: { email?: string | null } | null | undefined,
  committerUser: { login?: string | null } | null | undefined,
): CommitVerification | null {
  if (!v) return null;
  return {
    ok: Boolean(v.verified),
    reason: (v.reason ?? "").slice(0, 200),
    signer: v.signer?.name || v.signer?.username || null,
    signerLogin: v.signer?.username || null,
    signerEmail: v.signer?.email || null,
    committerLogin: committerUser?.login || null,
    committerEmail: committer?.email || null,
  };
}

const commitDetailSchema = commitSchema.extend({
  commit: z.object({
    message: z.string().max(65_536),
    author: z.object({ name: z.string().max(255).nullish(), email: z.string().max(255).nullish(), date: z.string().max(64).nullish() }).passthrough().nullish(),
    committer: z.object({ name: z.string().max(255).nullish(), email: z.string().max(255).nullish(), date: z.string().max(64).nullish() }).passthrough().nullish(),
    verification: verificationSchema.nullish(),
  }).passthrough(),
  committer: userSchema.nullish(),
  stats: z.object({ total: z.number().nullish(), additions: z.number().nullish(), deletions: z.number().nullish() }).passthrough().nullish(),
  files: z.array(z.object({ filename: z.string().max(4096), status: z.string().max(40).nullish() }).passthrough()).max(5000).nullish(),
}).passthrough();

const tagProtectionSchema = z.object({
  id: z.number().int().positive(),
  name_pattern: z.string().min(1).max(255),
  whitelist_usernames: z.array(z.string().max(255)).max(200).nullish(),
  whitelist_teams: z.array(z.string().max(255)).max(200).nullish(),
}).passthrough();
const tagSchema = z.object({
  name: z.string().min(1).max(255),
  message: z.string().max(65_536).nullish(),
  commit: z.object({ sha: z.string().max(64).nullish(), created: z.string().max(64).nullish() }).passthrough().nullish(),
  zipball_url: z.string().max(2048).nullish(),
  tarball_url: z.string().max(2048).nullish(),
}).passthrough();

const releaseSchema = z.object({
  id: z.number().int(),
  tag_name: z.string().min(1).max(255),
  target_commitish: z.string().max(255).nullish(),
  name: z.string().max(1024).nullish(),
  body: z.string().max(200_000).nullish(),
  draft: z.boolean().nullish(),
  prerelease: z.boolean().nullish(),
  created_at: z.string().max(64).nullish(),
  published_at: z.string().max(64).nullish(),
  author: userSchema.nullish(),
  assets: z.array(z.object({ id: z.number().int(), name: z.string().max(1024), size: z.number().nullish(), download_count: z.number().nullish(), browser_download_url: z.string().max(4096).nullish() }).passthrough()).max(500).nullish(),
}).passthrough();

const labelSchema = z.object({ name: z.string().max(255), color: z.string().max(16).nullish() }).passthrough();

const pullSchema = z.object({
  number: z.number().int().positive(),
  title: z.string().max(1024),
  body: z.string().max(262_144).nullish(),
  state: z.string().max(40),
  draft: z.boolean().nullish(),
  merged: z.boolean().nullish(),
  mergeable: z.boolean().nullish(),
  merged_at: z.string().max(64).nullish(),
  merged_by: userSchema.nullish(),
  created_at: z.string().max(64).nullish(),
  updated_at: z.string().max(64).nullish(),
  comments: z.number().int().nullish(),
  additions: z.number().int().nullish(),
  deletions: z.number().int().nullish(),
  changed_files: z.number().int().nullish(),
  html_url: z.string().max(2048),
  user: userSchema,
  labels: z.array(labelSchema).max(100).nullish(),
  head: z.object({ ref: z.string().max(255), sha: z.string().regex(COMMIT_SHA), repo: z.object({ full_name: z.string().max(512) }).passthrough().nullish() }).passthrough(),
  base: z.object({ ref: z.string().max(255) }).passthrough(),
  merge_base: z.string().max(64).nullish(),
  requested_reviewers: z.array(userSchema).max(100).nullish(),
  requested_reviewers_teams: z.array(z.object({ name: z.string().max(255) }).passthrough()).max(100).nullish(),
}).passthrough();

const changedFileSchema = z.object({
  filename: z.string().min(1).max(4096),
  previous_filename: z.string().max(4096).nullish(),
  status: z.string().max(40).nullish(),
  additions: z.number().int().nullish(),
  deletions: z.number().int().nullish(),
}).passthrough();

const reviewSchema = z.object({
  id: z.number().int().nullish(),
  user: userSchema.nullish(),
  state: z.string().max(40),
  body: z.string().max(65_536).nullish(),
  commit_id: z.string().max(64).nullish(),
  submitted_at: z.string().max(64).nullish(),
  dismissed: z.boolean().nullish(),
  stale: z.boolean().nullish(),
}).passthrough();

const commentSchema = z.object({
  id: z.number().int(),
  user: userSchema.nullish(),
  body: z.string().max(65_536),
  created_at: z.string().max(64).nullish(),
}).passthrough();

const reviewCommentSchema = z.object({
  id: z.number().int(),
  body: z.string().max(65_536),
  user: userSchema.nullish(),
  resolver: userSchema.nullish(),
  pull_request_review_id: z.number().int().nullish(),
  path: z.string().max(4096),
  commit_id: z.string().max(64).nullish(),
  position: z.number().int().nullish(),
  original_position: z.number().int().nullish(),
  diff_hunk: z.string().max(262_144).nullish(),
  created_at: z.string().max(64).nullish(),
}).passthrough();

const compareSchema = z.object({
  total_commits: z.number().int().nullish(),
  commits: z.array(commitSchema).max(500).nullish(),
}).passthrough();

const issueSchema = z.object({
  number: z.number().int().positive(),
  title: z.string().max(1024),
  body: z.string().max(262_144).nullish(),
  state: z.string().max(40),
  user: userSchema,
  labels: z.array(labelSchema).max(100).nullish(),
  comments: z.number().int().nullish(),
  created_at: z.string().max(64).nullish(),
  updated_at: z.string().max(64).nullish(),
  closed_at: z.string().max(64).nullish(),
  html_url: z.string().max(2048),
  pull_request: z.object({}).passthrough().nullish(),
  assignees: z.array(userSchema).max(50).nullish(),
  milestone: z.object({ id: z.number().int(), title: z.string().max(255) }).passthrough().nullish(),
}).passthrough();

const milestoneSchema = z.object({
  id: z.number().int(),
  title: z.string().max(255),
  description: z.string().max(65_536).nullish(),
  state: z.string().max(40),
  open_issues: z.number().int().nullish(),
  closed_issues: z.number().int().nullish(),
  due_on: z.string().max(64).nullish(),
}).passthrough();

const repoLabelSchema = z.object({ id: z.number().int(), name: z.string().max(255), color: z.string().max(16).nullish(), description: z.string().max(1024).nullish() }).passthrough();

const timelineSchema = z.object({
  id: z.number().int(),
  type: z.string().max(60),
  body: z.string().max(65_536).nullish(),
  user: userSchema.nullish(),
  created_at: z.string().max(64).nullish(),
  label: labelSchema.nullish(),
  ref_issue: z.object({ number: z.number().int(), title: z.string().max(1024), state: z.string().max(40).nullish(), pull_request: z.object({}).passthrough().nullish() }).passthrough().nullish(),
  assignee: userSchema.nullish(),
  removed_assignee: z.boolean().nullish(),
  milestone: z.object({ title: z.string().max(255) }).passthrough().nullish(),
  old_milestone: z.object({ title: z.string().max(255) }).passthrough().nullish(),
}).passthrough();

const editableFileSchema = z.object({
  type: z.string().max(40),
  sha: z.string().max(64),
  size: z.number().nullish(),
  encoding: z.string().max(40).nullish(),
  content: z.string().max(Math.ceil(MAX_FILE_BYTES * 1.4) + 1024).nullish(),
}).passthrough();

const issueTemplateSchema = z.object({
  name: z.string().max(255),
  title: z.string().max(255).nullish(),
  about: z.string().max(2000).nullish(),
  labels: z.array(z.unknown()).max(50).nullish(),
  file_name: z.string().max(1024).nullish(),
  content: z.string().max(65_536).nullish(),
  body: z.array(z.object({
    type: z.string().max(40),
    id: z.string().max(200).nullish(),
    attributes: z.record(z.string(), z.unknown()).nullish(),
    validations: z.record(z.string(), z.unknown()).nullish(),
  }).passthrough()).max(100).nullish(),
}).passthrough();

const createdPullSchema = z.object({ number: z.number().int().positive(), html_url: z.string().max(2048) }).passthrough();

export const MAX_LINE_COMMENT_REVIEWS = 30;
export const ISSUES_PER_PAGE = 25;
export const MAX_COMPARE_COMMITS = 250;

const treeSchema = z.object({
  tree: z.array(z.object({ path: z.string().max(4096), type: z.string().max(20) })).max(2000),
  truncated: z.boolean().optional().nullable(),
  total_count: z.number().int().nonnegative().optional().nullable(),
});
const rootTreeSchema = z.object({
  tree: z.array(z.object({ path: z.string().max(4096), type: z.string().max(20), mode: z.string().max(10), sha: z.string().regex(/^[0-9a-f]{40,64}$/) })).max(1000),
  total_count: z.number().int().nonnegative().optional().nullable(),
});
const combinedSchema = z.object({
  state: z.string().max(40).nullish(),
  statuses: z.array(z.object({
    context: z.string().max(255),
    status: z.string().max(40),
    description: z.string().max(1024).nullish(),
    target_url: z.string().max(2048).nullish(),
  }).passthrough()).nullish(),
}).passthrough();

export interface CodeRepository {
  name: string;
  fullName: string;
  description: string;
  private: boolean;
  mirror: boolean;
  archived: boolean;
  defaultBranch: string;
  stars: number;
  forks: number;
  openIssues: number;
  openPullRequests: number;
  updatedAt: string | null;
  htmlUrl: string;
  cloneUrl: string | null;
}

export interface CodeCommitStat extends CodeCommit { additions: number; deletions: number }
export interface CodeBranch { name: string; protected: boolean; sha: string | null; message: string; updatedAt: string | null }
export interface CodeTreeEntry {
  name: string;
  path: string;
  kind: "file" | "dir" | "symlink" | "submodule";
  size: number | null;
  /** The last commit that touched this path (servers that report it: Gitea 1.23+, Forgejo 10+). */
  lastCommitSha?: string | null;
  lastCommitAt?: string | null;
}
export type CodeFile =
  | { kind: "text"; path: string; size: number; text: string }
  | { kind: "binary"; path: string; size: number }
  | { kind: "too_large"; path: string; size: number };
export interface CodeCommit {
  sha: string;
  title: string;
  message: string;
  authorName: string;
  authorLogin: string | null;
  date: string | null;
  /** Parent commits, when the server listed them. */
  parents?: string[];
  /** The server's signature check, when it was asked for (`listCommits(..., { signatures: true })`). */
  verified?: CommitVerification | null;
}
export interface CodeCommitDetail extends CodeCommit {
  committerName: string | null;
  committedAt: string | null;
  /** Whether the server verified the commit's signature, and by whom (null when the server didn't say). */
  verified: CommitVerification | null;
  additions: number;
  deletions: number;
  files: Array<{ path: string; status: string }>;
}
export interface CodeTag { name: string; sha: string | null; message: string; zipUrl: string | null; tarUrl: string | null }
export interface CodeRelease {
  id: number;
  tag: string;
  target: string | null;
  name: string;
  body: string;
  draft: boolean;
  prerelease: boolean;
  publishedAt: string | null;
  author: string | null;
  assets: Array<{ id: number; name: string; size: number; downloads: number; url: string | null }>;
}
export interface CodePull {
  number: number;
  title: string;
  body: string;
  state: "open" | "closed" | "merged";
  draft: boolean;
  mergeable: boolean | null;
  mergedAt: string | null;
  mergedBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  comments: number;
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
  htmlUrl: string;
  authorLogin: string;
  /** May be empty or a no-reply address when the author hides it. */
  authorEmail: string;
  labels: Array<{ name: string; color: string | null }>;
  headRef: string;
  headSha: string;
  /** owner/name of the repository the head branch lives in, when the server says. */
  headRepo: string | null;
  baseRef: string;
  /** The commit the head branch forked from the base (what a merge compares against), when the server says. */
  mergeBase?: string | null;
  /** Server logins asked for a review and not yet answered (lower-case). */
  requestedReviewers?: string[];
  /** Server teams asked for a review. */
  requestedTeams?: string[];
}
export interface CodePullFile { path: string; previousPath: string | null; status: "added" | "deleted" | "modified" | "renamed"; additions: number; deletions: number }
export interface CodeReview { id: number; login: string; state: string; body: string; commitId: string | null; submittedAt: string | null; stale: boolean }
export interface CodeComment { id: number; login: string; body: string; createdAt: string | null }
export interface CodeLineComment {
  id: number;
  reviewId: number;
  login: string;
  body: string;
  path: string;
  side: "new" | "old";
  line: number;
  /** The commit the reviewer was looking at (the review's), or the server's own pick when unknown. */
  commitId: string | null;
  /** The commented line's text when the comment was written, from the server's diff excerpt. */
  lineText: string | null;
  createdAt: string | null;
  resolved: boolean;
}
export interface CodeLabel { id: number; name: string; color: string | null; description: string }
export interface CodeIssue {
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  authorLogin: string;
  labels: Array<{ name: string; color: string | null }>;
  comments: number;
  createdAt: string | null;
  updatedAt: string | null;
  closedAt: string | null;
  htmlUrl: string;
  assignees: string[];
  milestone: { id: number; title: string } | null;
}
export interface CodeMilestone { id: number; title: string; description: string; state: "open" | "closed"; openIssues: number; closedIssues: number; dueOn: string | null }
export interface CodeIssueFormField {
  type: "markdown" | "textarea" | "input" | "dropdown" | "checkboxes";
  id: string;
  label: string;
  description: string;
  placeholder: string;
  /** Markdown text for `markdown`; the starting value for `textarea` and `input`. */
  value: string;
  options: Array<{ label: string; required: boolean }>;
  multiple: boolean;
  required: boolean;
}
export interface CodeIssueTemplate {
  name: string;
  about: string;
  title: string;
  labels: string[];
  fileName: string;
  /** The body of a Markdown template. */
  content: string;
  /** The fields of a YAML issue form (empty for Markdown templates). */
  fields: CodeIssueFormField[];
}
/** One file change in a multi-file commit. `sha` is the blob the change was made against (required to update or delete). */
export type CodeFileChange =
  | { operation: "create"; path: string; text: string }
  | { operation: "update"; path: string; sha: string; text: string; /** Set to rename: the file's current path. */ fromPath?: string }
  | { operation: "delete"; path: string; sha: string };
export type CodeIssueEvent =
  | { kind: "comment"; id: number; login: string; body: string; at: string | null }
  | { kind: "closed" | "reopened"; id: number; login: string; at: string | null }
  | { kind: "labeled" | "unlabeled"; id: number; login: string; at: string | null; label: { name: string; color: string | null } }
  | { kind: "referenced"; id: number; login: string; at: string | null; ref: { number: number; title: string; isPull: boolean; state: string } }
  | { kind: "assigned" | "unassigned"; id: number; login: string; at: string | null; assignee: string }
  | { kind: "milestoned" | "demilestoned"; id: number; login: string; at: string | null; milestone: string };
export interface CodeCompare { totalCommits: number; commits: CodeCommit[] }
export interface CodeStatus { context: string; state: string; description: string; targetUrl: string | null }

export type MergeStyle = "merge" | "squash" | "rebase";
export const MERGE_STYLES: readonly MergeStyle[] = ["merge", "squash", "rebase"];

function fileStatus(status: string | null | undefined): CodePullFile["status"] {
  const s = (status ?? "").toLowerCase();
  if (s === "added") return "added";
  if (s === "deleted" || s === "removed") return "deleted";
  if (s === "renamed") return "renamed";
  return "modified";
}

function decodeBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text.replace(/\s+/g, "")), (c) => c.charCodeAt(0));
}

/** Text unless it has a NUL byte in the first 8 KB or isn't valid UTF-8. */
export function looksBinary(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 8192);
  if (head.includes(0)) return true;
  try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); return false; } catch { return true; }
}

/** A repository path: no leading slash, no `..`, no empty segments. */
export function cleanRepoPath(path: string): string | null {
  const trimmed = path.replace(/^\/+|\/+$/g, "");
  if (trimmed === "") return "";
  if (trimmed.length > 4096) return null;
  const parts = trimmed.split("/");
  if (parts.some((part) => part === "" || part === "." || part === ".." || /[\u0000-\u001f]/.test(part))) return null;
  return trimmed;
}

/** Branch, tag or commit name accepted in `ref`. */
export function cleanRef(ref: string): string | null {
  if (!ref || ref.length > 255 || ref.startsWith("-") || ref.includes("..") || /[\s~^:?*[\\\u0000-\u001f]/.test(ref)) return null;
  return ref;
}

function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

/** Whether a branch protection rule name (a branch or a glob with * and **) covers a branch. */
export function protectionRuleMatches(rule: string, branch: string): boolean {
  if (!rule) return false;
  if (!rule.includes("*")) return rule === branch;
  const pattern = rule.split("**").map((part) => part.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")).join(".*");
  return new RegExp(`^${pattern}$`).test(branch);
}

export function createForgejoCodeClient(credential: ForgejoCredential, repository: { owner: string; name: string }, opts: ForgejoApiOptions = {}) {
  if (!SEGMENT.test(repository.owner) || !SEGMENT.test(repository.name)) throw new Error("forgejo_not_found");
  const api = createForgejoApi(credential, opts);
  const repoPath = `/api/v1/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`;
  const sameServer = (url: string) => { try { return new URL(url).origin === api.origin; } catch { return false; } };

  function toPull(row: z.infer<typeof pullSchema>): CodePull {
    return {
      number: row.number,
      title: row.title,
      body: row.body ?? "",
      state: row.merged ? "merged" : row.state === "open" ? "open" : "closed",
      draft: Boolean(row.draft) || /^(wip|draft)\b[:\s]/i.test(row.title),
      mergeable: row.mergeable ?? null,
      mergedAt: row.merged_at ?? null,
      mergedBy: row.merged_by?.login ?? null,
      createdAt: row.created_at ?? null,
      updatedAt: row.updated_at ?? null,
      comments: row.comments ?? 0,
      additions: row.additions ?? null,
      deletions: row.deletions ?? null,
      changedFiles: row.changed_files ?? null,
      htmlUrl: row.html_url,
      authorLogin: row.user.login,
      authorEmail: row.user.email ?? "",
      labels: (row.labels ?? []).map((label) => ({ name: label.name, color: label.color ?? null })),
      headRef: row.head.ref,
      headSha: row.head.sha,
      headRepo: row.head.repo?.full_name ?? null,
      baseRef: row.base.ref,
      mergeBase: row.merge_base && COMMIT_SHA.test(row.merge_base) ? row.merge_base : null,
      requestedReviewers: (row.requested_reviewers ?? []).map((user) => user.login.toLowerCase()),
      requestedTeams: (row.requested_reviewers_teams ?? []).map((team) => team.name),
    };
  }

  function toRelease(row: z.infer<typeof releaseSchema>): CodeRelease {
    return {
      id: row.id,
      tag: row.tag_name,
      target: row.target_commitish ?? null,
      name: (row.name || row.tag_name).slice(0, 300),
      body: row.body ?? "",
      draft: Boolean(row.draft),
      prerelease: Boolean(row.prerelease),
      publishedAt: row.published_at ?? row.created_at ?? null,
      author: row.author?.login ?? null,
      assets: (row.assets ?? []).map((asset) => ({ id: asset.id, name: asset.name, size: asset.size ?? 0, downloads: asset.download_count ?? 0, url: asset.browser_download_url && sameServer(asset.browser_download_url) ? asset.browser_download_url : null })),
    };
  }

  function toCommit(row: z.infer<typeof commitSchema>): CodeCommit {
    return {
      sha: row.sha,
      title: row.commit.message.split("\n")[0].slice(0, 300),
      message: row.commit.message.slice(0, 4000),
      authorName: row.commit.author?.name ?? row.author?.login ?? "Unknown",
      authorLogin: row.author?.login ?? null,
      date: row.commit.author?.date ?? null,
      ...(row.parents ? { parents: row.parents.map((parent) => parent.sha).filter((sha) => COMMIT_SHA.test(sha)) } : {}),
    };
  }

  function toIssue(row: z.infer<typeof issueSchema>): CodeIssue {
    return {
      number: row.number,
      title: row.title,
      body: row.body ?? "",
      state: row.state === "closed" ? "closed" : "open",
      authorLogin: row.user.login,
      labels: (row.labels ?? []).map((label) => ({ name: label.name, color: label.color ?? null })),
      comments: row.comments ?? 0,
      createdAt: row.created_at ?? null,
      updatedAt: row.updated_at ?? null,
      closedAt: row.closed_at ?? null,
      htmlUrl: row.html_url,
      assignees: (row.assignees ?? []).map((user) => user.login),
      milestone: row.milestone ? { id: row.milestone.id, title: row.milestone.title } : null,
    };
  }

  function base64Text(text: string): string {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }

  function writtenId(result: unknown): number | null {
    return result && typeof result === "object" && typeof (result as { id?: unknown }).id === "number" ? (result as { id: number }).id : null;
  }

  function checkNumber(number: number) {
    if (!Number.isInteger(number) || number < 1) throw new Error("forgejo_not_found");
  }

  return {
    origin: api.origin,

    async getRepository(): Promise<CodeRepository | null> {
      const row = await api.getJson(repoPath, {}, repoSchema, { allowMissing: true });
      if (!row || !sameServer(row.html_url)) return null;
      return {
        name: row.name,
        fullName: row.full_name,
        description: row.description ?? "",
        private: Boolean(row.private),
        mirror: Boolean(row.mirror),
        archived: Boolean(row.archived),
        defaultBranch: row.default_branch || "main",
        stars: row.stars_count ?? 0,
        forks: row.forks_count ?? 0,
        openIssues: row.open_issues_count ?? 0,
        openPullRequests: row.open_pr_counter ?? 0,
        updatedAt: row.updated_at ?? null,
        htmlUrl: row.html_url,
        cloneUrl: row.clone_url ?? null,
      };
    },

    async listBranches(): Promise<CodeBranch[]> {
      const rows = await api.getJson(`${repoPath}/branches`, { limit: "100", page: "1" }, z.array(branchSchema).max(200));
      return (rows ?? []).map((row) => ({
        name: row.name,
        protected: Boolean(row.protected),
        sha: row.commit?.id ?? null,
        message: (row.commit?.message ?? "").split("\n")[0].slice(0, 200),
        updatedAt: row.commit?.timestamp ?? null,
      }));
    },

    /** First lines of up to 30 commits by SHA, for "last change" next to each file. Unknown SHAs are left out. */
    async commitTitles(shas: string[]): Promise<Record<string, string>> {
      const unique = [...new Set(shas.filter((sha) => COMMIT_SHA.test(sha)))].slice(0, 30);
      const rows = await Promise.all(unique.map(async (sha) => {
        const row = await api.getJson(`${repoPath}/git/commits/${sha}`, { stat: "false", verification: "false", files: "false" }, z.object({ commit: z.object({ message: z.string().max(100_000) }).passthrough() }).passthrough(), { allowMissing: true }).catch(() => null);
        return [sha, row ? row.commit.message.split("\n")[0].slice(0, 200) : null] as const;
      }));
      return Object.fromEntries(rows.filter((row): row is readonly [string, string] => row[1] !== null));
    },

    /** Bytes of code per language, largest first ({} when the server can't say). */
    async getLanguages(): Promise<Array<{ name: string; bytes: number }>> {
      const row = await api.getJson(`${repoPath}/languages`, {}, z.record(z.string().max(100), z.number().nonnegative()), { allowMissing: true }).catch(() => null);
      return Object.entries(row ?? {}).map(([name, bytes]) => ({ name, bytes })).sort((a, b) => b.bytes - a.bytes).slice(0, 30);
    },

    /** A directory listing on `ref`, folders first; null when the path doesn't exist or is a file. */
    async listTree(ref: string, path: string): Promise<CodeTreeEntry[] | null> {
      const clean = cleanRepoPath(path);
      const safeRef = cleanRef(ref);
      if (clean === null || !safeRef) return null;
      const target = clean ? `${repoPath}/contents/${encodePath(clean)}` : `${repoPath}/contents`;
      const rows = await api.getJson(target, { ref: safeRef }, z.union([z.array(entrySchema).max(5000), entrySchema]), { allowMissing: true });
      if (!rows || !Array.isArray(rows)) return null;
      const kinds = new Set(["file", "dir", "symlink", "submodule"]);
      return rows
        .map((row) => ({ name: row.name, path: row.path, kind: (kinds.has(row.type) ? row.type : "file") as CodeTreeEntry["kind"], size: row.size ?? null, lastCommitSha: row.last_commit_sha && COMMIT_SHA.test(row.last_commit_sha) ? row.last_commit_sha : null, lastCommitAt: row.last_committer_date ?? null }))
        .sort((a, b) => (a.kind === "dir" ? 0 : 1) - (b.kind === "dir" ? 0 : 1) || a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
    },

    /**
     * Every file path on `ref` (blobs only, recursive), for "Go to file".
     * Reads at most MAX_FILE_INDEX paths; `truncated` says when there were more.
     * Null when the ref doesn't exist.
     */
    async listAllFiles(ref: string): Promise<{ paths: string[]; truncated: boolean } | null> {
      const safeRef = cleanRef(ref);
      if (!safeRef) return null;
      // Resolve the ref first: the tree endpoint answers 400, not 404, for an unknown ref.
      const head = await api.getJson(`${repoPath}/commits`, { sha: safeRef, limit: "1", page: "1", stat: "false", verification: "false", files: "false" }, z.array(commitSchema).max(5), { allowMissing: true });
      const sha = head?.[0]?.sha;
      if (!sha || !COMMIT_SHA.test(sha)) return null;
      const paths: string[] = [];
      let truncated = false;
      for (let page = 1; page <= Math.ceil(MAX_FILE_INDEX / FILE_INDEX_PAGE); page += 1) {
        const row = await api.getJson(`${repoPath}/git/trees/${sha}`, { recursive: "true", per_page: String(FILE_INDEX_PAGE), page: String(page) }, treeSchema, { allowMissing: true, limit: 4 * 1024 * 1024 });
        if (!row) return page === 1 ? null : { paths, truncated: true };
        for (const entry of row.tree) if (entry.type === "blob" && cleanRepoPath(entry.path)) paths.push(entry.path);
        const total = row.total_count ?? 0;
        if (row.tree.length < FILE_INDEX_PAGE || page * FILE_INDEX_PAGE >= total) { truncated = Boolean(row.truncated); break; }
        if (page * FILE_INDEX_PAGE >= MAX_FILE_INDEX) { truncated = true; break; }
      }
      return { paths: paths.slice(0, MAX_FILE_INDEX), truncated: truncated || paths.length > MAX_FILE_INDEX };
    },

    /** One file on `ref`; null when it doesn't exist. Large and binary files are described, not returned. */
    async readFile(ref: string, path: string): Promise<CodeFile | null> {
      const clean = cleanRepoPath(path);
      const safeRef = cleanRef(ref);
      if (!clean || !safeRef) return null;
      const row = await api.getJson(`${repoPath}/contents/${encodePath(clean)}`, { ref: safeRef }, z.union([fileSchema, z.array(entrySchema).max(5000)]), { allowMissing: true, limit: Math.ceil(MAX_FILE_BYTES * 1.5) + 64 * 1024 })
        .catch((error: unknown) => {
          if (error instanceof Error && /too_large|limit|too large|exceed/i.test(error.message)) return "too_large" as const;
          throw error;
        });
      if (row === "too_large") return { kind: "too_large", path: clean, size: MAX_FILE_BYTES + 1 };
      if (!row || Array.isArray(row) || row.type !== "file") return null;
      const size = row.size ?? 0;
      if (size > MAX_FILE_BYTES || typeof row.content !== "string" || row.encoding !== "base64") return { kind: "too_large", path: clean, size };
      const bytes = decodeBase64(row.content);
      if (looksBinary(bytes)) return { kind: "binary", path: clean, size };
      return { kind: "text", path: clean, size, text: new TextDecoder("utf-8").decode(bytes) };
    },

    /** A branch's commits, newest first; with `signatures` each carries the server's signature check. */
    async listCommits(ref: string, limit = 15, path?: string, page = 1, opts: { signatures?: boolean } = {}): Promise<CodeCommit[]> {
      const safeRef = cleanRef(ref);
      if (!safeRef) return [];
      const query: Record<string, string> = { sha: safeRef, limit: String(Math.min(50, Math.max(1, limit))), page: String(Math.max(1, Math.min(1000, Math.floor(page) || 1))), stat: "false", verification: opts.signatures ? "true" : "false", files: "false" };
      const cleanPath = path ? cleanRepoPath(path) : "";
      if (cleanPath) query.path = cleanPath;
      if (opts.signatures) {
        const rows = await api.getJson(`${repoPath}/commits`, query, z.array(commitDetailSchema.pick({ sha: true, html_url: true, commit: true, author: true, committer: true, parents: true })).max(100), { allowMissing: true, limit: 4 * 1024 * 1024 });
        return (rows ?? []).map((row) => ({ ...toCommit(row), verified: toVerification(row.commit.verification, row.commit.committer, row.committer) }));
      }
      const rows = await api.getJson(`${repoPath}/commits`, query, z.array(commitSchema).max(100), { allowMissing: true });
      return (rows ?? []).map(toCommit);
    },

    /** Commits with their line counts (for contributor activity); 50 a page. */
    async listCommitStats(ref: string, page = 1): Promise<CodeCommitStat[]> {
      const safeRef = cleanRef(ref);
      if (!safeRef) return [];
      const rows = await api.getJson(`${repoPath}/commits`, { sha: safeRef, limit: "50", page: String(Math.max(1, Math.min(1000, Math.floor(page) || 1))), stat: "true", verification: "false", files: "false" }, z.array(commitDetailSchema.pick({ sha: true, commit: true, author: true, parents: true, stats: true })).max(100), { allowMissing: true, limit: 8 * 1024 * 1024 });
      return (rows ?? []).map((row) => ({ ...toCommit(row as z.infer<typeof commitSchema>), additions: row.stats?.additions ?? 0, deletions: row.stats?.deletions ?? 0 }));
    },

    /** The commit a branch, tag or SHA points at; null when it doesn't exist. */
    async resolveRef(ref: string): Promise<string | null> {
      const safeRef = cleanRef(ref);
      if (!safeRef) return null;
      const rows = await api.getJson(`${repoPath}/commits`, { sha: safeRef, limit: "1", stat: "false", verification: "false", files: "false" }, z.array(commitSchema).max(5), { allowMissing: true });
      return rows?.[0]?.sha ?? null;
    },

    /** One commit with its stats, files, committer and signature check; null when the SHA isn't in this repository. */
    async getCommit(sha: string): Promise<CodeCommitDetail | null> {
      if (!COMMIT_SHA.test(sha)) return null;
      const row = await api.getJson(`${repoPath}/git/commits/${sha}`, { stat: "true", verification: "true", files: "true" }, commitDetailSchema, { allowMissing: true, limit: 4 * 1024 * 1024 });
      if (!row) return null;
      const verification = row.commit.verification;
      return {
        ...toCommit(row),
        message: row.commit.message.slice(0, 20_000),
        committerName: row.commit.committer?.name ?? row.committer?.login ?? null,
        committedAt: row.commit.committer?.date ?? null,
        verified: toVerification(verification, row.commit.committer, row.committer),
        additions: row.stats?.additions ?? 0,
        deletions: row.stats?.deletions ?? 0,
        files: (row.files ?? []).map((file) => ({ path: file.filename, status: file.status ?? "modified" })),
      };
    },

    /** How many commits `ref` has, or how many it has that `notRef` doesn't (ahead/behind); null when unknown. */
    async countCommits(ref: string, notRef?: string): Promise<number | null> {
      const safeRef = cleanRef(ref);
      const safeNot = notRef === undefined ? null : cleanRef(notRef);
      if (!safeRef || (notRef !== undefined && !safeNot)) return null;
      return api.count(`${repoPath}/commits`, { sha: safeRef, ...(safeNot ? { not: safeNot } : {}), stat: "false", verification: "false", files: "false" });
    },

    /** The merged pull request that brought a commit in, if the server knows one. */
    async pullForCommit(sha: string): Promise<{ number: number; title: string } | null> {
      if (!COMMIT_SHA.test(sha)) return null;
      const row = await api.getJson(`${repoPath}/commits/${sha}/pull`, {}, z.object({ number: z.number().int().positive(), title: z.string().max(1024), html_url: z.string().max(2048) }).passthrough(), { allowMissing: true }).catch(() => null);
      return row && sameServer(row.html_url) ? { number: row.number, title: row.title } : null;
    },

    /** Tags, newest first as the server orders them; 50 a page. */
    async listTags(page = 1): Promise<CodeTag[]> {
      const rows = await api.getJson(`${repoPath}/tags`, { limit: "50", page: String(Math.max(1, Math.min(200, page))) }, z.array(tagSchema).max(100), { allowMissing: true });
      return (rows ?? []).map((row) => ({ name: row.name, sha: row.commit?.sha && COMMIT_SHA.test(row.commit.sha) ? row.commit.sha : null, message: (row.message ?? "").slice(0, 2000), zipUrl: row.zipball_url && sameServer(row.zipball_url) ? row.zipball_url : null, tarUrl: row.tarball_url && sameServer(row.tarball_url) ? row.tarball_url : null }));
    },

    /** Releases with their notes and files, newest first (drafts only show when V19's token can push). */
    async listReleases(page = 1): Promise<CodeRelease[]> {
      const rows = await api.getJson(`${repoPath}/releases`, { limit: "20", page: String(Math.max(1, Math.min(200, page))) }, z.array(releaseSchema).max(50), { allowMissing: true, limit: 4 * 1024 * 1024 });
      return (rows ?? []).map(toRelease);
    },

    /** Creates a branch at an exact commit. */
    async createBranch(name: string, sha: string): Promise<void> {
      const safe = cleanRef(name);
      if (!safe || !COMMIT_SHA.test(sha)) throw new Error("forgejo_not_found");
      await api.write("POST", `${repoPath}/branches`, { new_branch_name: safe, old_ref_name: sha });
    },

    /** Creates a tag at an exact commit; with a message it is an annotated tag. */
    async createTag(name: string, sha: string, message: string): Promise<void> {
      const safe = cleanRef(name);
      if (!safe || !COMMIT_SHA.test(sha)) throw new Error("forgejo_not_found");
      await api.write("POST", `${repoPath}/tags`, { tag_name: safe, target: sha, message: message.slice(0, 10_000) });
    },

    /** The server's tag protection rules; null when the server has no tag protection (404). */
    async listTagProtections(): Promise<TagProtection[] | null> {
      const rows = await api.getJson(`${repoPath}/tag_protections`, {}, z.array(tagProtectionSchema).max(200), { allowMissing: true });
      if (!rows) return null;
      return rows.map((row) => ({ id: row.id, pattern: row.name_pattern, users: [...(row.whitelist_usernames ?? [])], teams: [...(row.whitelist_teams ?? [])] }));
    },

    /** Protects tags matching `pattern` so only `users` may create or delete them. */
    async createTagProtection(pattern: string, users: string[]): Promise<void> {
      if (!pattern || pattern.length > 255 || users.length === 0) throw new Error("forgejo_not_found");
      await api.write("POST", `${repoPath}/tag_protections`, { name_pattern: pattern, whitelist_usernames: users.slice(0, 20) });
    },

    /** Removes one tag protection rule. */
    async deleteTagProtection(id: number): Promise<void> {
      checkNumber(id);
      await api.write("DELETE", `${repoPath}/tag_protections/${id}`);
    },

    /** The login of the account V19's token belongs to. */
    async selfLogin(): Promise<string | null> {
      const row = await api.getJson(`/api/v1/user`, {}, userSchema, { allowMissing: true });
      return row?.login ?? null;
    },

    /** Creates a release on a tag. A new tag is made at `target` when the tag doesn't exist yet. Returns the release id. */
    async createRelease(input: { tag: string; target: string; name: string; body: string; draft: boolean; prerelease: boolean }): Promise<number | null> {
      const safe = cleanRef(input.tag);
      const target = cleanRef(input.target);
      if (!safe || !target) throw new Error("forgejo_not_found");
      const row = await api.write("POST", `${repoPath}/releases`, { tag_name: safe, target_commitish: target, name: input.name.slice(0, 300), body: input.body.slice(0, 100_000), draft: input.draft, prerelease: input.prerelease });
      const id = (row as { id?: unknown } | null)?.id;
      return typeof id === "number" && Number.isInteger(id) ? id : null;
    },

    /** Publishes a draft release (or turns a pre-release into a full one). */
    async updateRelease(id: number, change: { draft?: boolean; prerelease?: boolean }): Promise<void> {
      checkNumber(id);
      await api.write("PATCH", `${repoPath}/releases/${id}`, change);
    },

    /** Deletes a release; its tag stays. */
    async deleteRelease(id: number): Promise<void> {
      checkNumber(id);
      await api.write("DELETE", `${repoPath}/releases/${id}`);
    },

    /** One release by id; null when gone. */
    async getRelease(id: number): Promise<CodeRelease | null> {
      checkNumber(id);
      const row = await api.getJson(`${repoPath}/releases/${id}`, {}, releaseSchema, { allowMissing: true, limit: 4 * 1024 * 1024 });
      return row ? toRelease(row) : null;
    },

    /** Deletes a branch. The caller must have refused the default branch and protected branches first. */
    async deleteBranch(name: string): Promise<void> {
      const safe = cleanRef(name);
      if (!safe) throw new Error("forgejo_not_found");
      await api.write("DELETE", `${repoPath}/branches/${safe.split("/").map(encodeURIComponent).join("/")}`);
    },

    async listPulls(state: "open" | "closed" | "all", page = 1): Promise<CodePull[]> {
      const rows = await api.getJson(`${repoPath}/pulls`, { state, sort: "recentupdate", limit: String(PULLS_PER_PAGE), page: String(Math.max(1, Math.min(200, page))) }, z.array(pullSchema).max(PULLS_PER_PAGE * 2));
      return (rows ?? []).filter((row) => sameServer(row.html_url)).map(toPull);
    },

    /** Every open pull request, up to 100 (four pages), for finding stacks. */
    async listOpenPulls(): Promise<CodePull[]> {
      const all: CodePull[] = [];
      for (let page = 1; page <= OPEN_PULLS_LIMIT / PULLS_PER_PAGE; page += 1) {
        const rows = await this.listPulls("open", page);
        all.push(...rows);
        if (rows.length < PULLS_PER_PAGE) break;
      }
      return all;
    },
    /** Points a pull request at another target branch. */
    async setPullBase(number: number, base: string): Promise<void> {
      checkNumber(number);
      if (!base || base.length > 255) throw new Error("forgejo_conflict");
      await api.write("PATCH", `${repoPath}/pulls/${number}`, { base });
    },
    /** Closes a pull request without merging it. */
    async closePull(number: number): Promise<void> {
      checkNumber(number);
      await api.write("PATCH", `${repoPath}/pulls/${number}`, { state: "closed" });
    },
    /**
     * The status checks branch protection requires on a branch, or null when the server doesn't say
     * (no protection, no status rule, or the token can't read protection). Rule names may be globs.
     */
    async requiredStatusContexts(branch: string): Promise<string[] | null> {
      const rows = await api.getJson(`${repoPath}/branch_protections`, {}, z.array(z.object({ rule_name: z.string().max(255).optional(), branch_name: z.string().max(255).optional(), enable_status_check: z.boolean().optional(), status_check_contexts: z.array(z.string().max(255)).max(100).nullish() }).passthrough()).max(100), { allowMissing: true }).catch(() => null);
      const rule = (rows ?? []).find((row) => protectionRuleMatches(row.rule_name || row.branch_name || "", branch));
      if (!rule || !rule.enable_status_check) return null;
      return [...new Set(rule.status_check_contexts ?? [])];
    },
    /**
     * A fingerprint of the files a commit holds: two commits with the same fingerprint hold exactly
     * the same files. Built from the root folder's entries (each with its git hash, which covers
     * everything below it), because the server's API reports the commit's own hash as its tree's.
     * Null when it can't be read in full.
     */
    async filesFingerprint(sha: string): Promise<string | null> {
      if (!COMMIT_SHA.test(sha)) return null;
      const lines: string[] = [];
      for (let page = 1; page <= 10; page += 1) {
        const row = await api.getJson(`${repoPath}/git/trees/${sha}`, { per_page: "1000", page: String(page) }, rootTreeSchema, { allowMissing: true, limit: 2 * 1024 * 1024 });
        if (!row) return null;
        for (const entry of row.tree) lines.push(`${entry.mode} ${entry.type} ${entry.sha} ${entry.path}`);
        const total = row.total_count ?? lines.length;
        if (lines.length >= total || row.tree.length === 0) return lines.length >= total ? createHash("sha256").update(lines.sort().join("\n")).digest("hex") : null;
      }
      return null;
    },
    /**
     * Brings a pull request's branch up to date with its target: by merging the target into it, or
     * (for repositories that keep linear history) by rebasing it, which rewrites the branch.
     */
    async updatePullBranch(number: number, style: "merge" | "rebase" = "merge"): Promise<void> {
      checkNumber(number);
      await api.write("POST", `${repoPath}/pulls/${number}/update`, undefined, 60_000, { style });
    },
    /** Whether the server has a key to sign the commits it writes for this repository (merges, updates); null when it can't tell. */
    async serverSigns(): Promise<boolean | null> {
      return (await this.serverSigningKey()).signs;
    },
    /**
     * The server's own signing key: whether it has one (null when it can't tell) and the key IDs in it
     * (null when unreadable), so V19 can tell the server's signatures from a person's.
     */
    async serverSigningKey(): Promise<{ signs: boolean | null; keyIds: string[] | null }> {
      try {
        const text = await api.getText(`${repoPath}/signing-key.gpg`, {}, 64 * 1024);
        if (text === null) return { signs: null, keyIds: null };
        const signs = /BEGIN PGP PUBLIC KEY BLOCK/.test(text);
        if (!signs) return { signs: false, keyIds: [] };
        const ids = armoredKeyIds(text);
        return { signs, keyIds: ids.length > 0 ? ids : null };
      } catch (error) {
        return forgejoErrorCode(error) === "forgejo_not_found" ? { signs: false, keyIds: [] } : { signs: null, keyIds: null };
      }
    },
    /** Which merge styles the repository allows (null for a style the server didn't report), or null when unreadable. */
    async mergeStyleSettings(): Promise<{ merge: boolean | null; rebase: boolean | null; squash: boolean | null; rebaseUpdate: boolean | null } | null> {
      const row = await api.getJson(repoPath, {}, repoSchema, { allowMissing: true }).catch(() => null);
      if (!row || !sameServer(row.html_url)) return null;
      return { merge: row.allow_merge_commits ?? null, rebase: row.allow_rebase ?? null, squash: row.allow_squash_merge ?? null, rebaseUpdate: row.allow_rebase_update ?? null };
    },
    /**
     * Whether branch protection on the branch requires signed commits: false when no rule covers it,
     * null when protection couldn't be read.
     */
    async signedCommitsRequired(branch: string): Promise<boolean | null> {
      const rows = await api.getJson(`${repoPath}/branch_protections`, {}, z.array(z.object({ rule_name: z.string().max(255).optional(), branch_name: z.string().max(255).optional(), require_signed_commits: z.boolean().nullish() }).passthrough()).max(100), { allowMissing: true }).catch(() => undefined);
      if (rows === undefined || rows === null) return null;
      const rule = rows.find((row) => protectionRuleMatches(row.rule_name || row.branch_name || "", branch));
      return Boolean(rule?.require_signed_commits);
    },
    /** The pull request's commits (at most 50) with the server's signature check and parent count. */
    async listPullCommitSignatures(number: number): Promise<Array<{ sha: string; title: string; parentCount: number | null; verified: CommitVerification | null }>> {
      checkNumber(number);
      const rows = await api.getJson(`${repoPath}/pulls/${number}/commits`, { limit: "50", page: "1", stat: "false", verification: "true", files: "false" }, z.array(commitDetailSchema.pick({ sha: true, commit: true, committer: true, parents: true })).max(100));
      return (rows ?? []).map((row) => {
        const v = row.commit.verification;
        return {
          sha: row.sha,
          title: row.commit.message.split("\n")[0]!.slice(0, 200),
          parentCount: row.parents ? row.parents.length : null,
          verified: toVerification(v, row.commit.committer, row.committer),
        };
      });
    },
    async getPull(number: number): Promise<CodePull | null> {
      checkNumber(number);
      const row = await api.getJson(`${repoPath}/pulls/${number}`, {}, pullSchema, { allowMissing: true });
      if (!row || !sameServer(row.html_url)) return null;
      return toPull(row);
    },

    async listPullFiles(number: number): Promise<CodePullFile[]> {
      checkNumber(number);
      const files: CodePullFile[] = [];
      for (let page = 1; page <= 7; page += 1) {
        const rows = await api.getJson(`${repoPath}/pulls/${number}/files`, { limit: "50", page: String(page) }, z.array(changedFileSchema).max(100));
        for (const row of rows ?? []) {
          files.push({ path: row.filename, previousPath: row.previous_filename || null, status: fileStatus(row.status), additions: row.additions ?? 0, deletions: row.deletions ?? 0 });
        }
        if (!rows || rows.length < 50) break;
      }
      return files;
    },

    /**
     * A file's text at a commit, up to `limit` bytes, for reading lockfiles. `missing` when the file isn't
     * there, `too_large` past the limit; any other failure throws.
     */
    async readRawFile(ref: string, path: string, limit: number): Promise<{ text: string } | "missing" | "too_large"> {
      const clean = cleanRepoPath(path);
      const safeRef = cleanRef(ref);
      if (!clean || !safeRef) throw new Error("forgejo_api_failed");
      try {
        const bytes = await api.getBytes(`${repoPath}/raw/${encodePath(clean)}`, { ref: safeRef }, limit);
        if (!bytes) return "too_large";
        return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
      } catch (error) {
        if (error instanceof Error && error.message === "forgejo_not_found") return "missing";
        throw error;
      }
    },

    /** The pull request's unified diff, or null when it's larger than V19 shows. */
    async getPullDiff(number: number): Promise<string | null> {
      checkNumber(number);
      return api.getText(`${repoPath}/pulls/${number}.diff`, {}, MAX_DIFF_BYTES);
    },

    async listPullCommits(number: number): Promise<CodeCommit[]> {
      checkNumber(number);
      const rows = await api.getJson(`${repoPath}/pulls/${number}/commits`, { limit: "50", page: "1", stat: "false", verification: "false", files: "false" }, z.array(commitSchema).max(100));
      return (rows ?? []).map(toCommit);
    },

    async listReviews(number: number): Promise<CodeReview[]> {
      checkNumber(number);
      const rows = await api.getJson(`${repoPath}/pulls/${number}/reviews`, { limit: "50", page: "1" }, z.array(reviewSchema).max(200));
      return (rows ?? []).flatMap((row, index) => row.user ? [{
        id: row.id ?? -(index + 1),
        login: row.user.login,
        state: row.state.toUpperCase(),
        body: row.body ?? "",
        commitId: row.commit_id ?? null,
        submittedAt: row.submitted_at ?? null,
        stale: Boolean(row.dismissed || row.stale),
      }] : []);
    },

    async listComments(number: number): Promise<CodeComment[]> {
      checkNumber(number);
      const rows = await api.getJson(`/api/v1/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/issues/${number}/comments`, { limit: "100", page: "1" }, z.array(commentSchema).max(200));
      return (rows ?? []).map((row) => ({ id: row.id, login: row.user?.login ?? "unknown", body: row.body, createdAt: row.created_at ?? null }));
    },

    async readStatuses(sha: string): Promise<CodeStatus[]> {
      if (!COMMIT_SHA.test(sha)) throw new Error("forgejo_api_failed");
      const combined = await api.getJson(`${repoPath}/commits/${sha}/status`, {}, combinedSchema, { allowMissing: true });
      return (combined?.statuses ?? []).map((status) => ({ context: status.context, state: status.status, description: status.description ?? "", targetUrl: status.target_url ?? null }));
    },

    /** Login of the account behind V19's token, or null. */
    async tokenLogin(): Promise<string | null> {
      try {
        const me = await api.getJson("/api/v1/user", {}, userSchema, { allowMissing: true });
        return me ? me.login.toLowerCase() : null;
      } catch {
        return null;
      }
    },

    async addComment(number: number, body: string): Promise<{ id: number | null }> {
      checkNumber(number);
      const result = await api.write("POST", `/api/v1/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/issues/${number}/comments`, { body });
      return { id: writtenId(result) };
    },

    /**
     * Comments left on diff lines, from the given reviews (newest reviews
     * first, at most MAX_LINE_COMMENT_REVIEWS). `line` is the file's line
     * number on the side the comment was left on.
     */
    async listLineComments(number: number, reviewIds: number[], reviewCommits: Record<number, string | null> = {}): Promise<CodeLineComment[]> {
      checkNumber(number);
      const ids = [...new Set(reviewIds.filter((id) => Number.isInteger(id) && id > 0))].sort((a, b) => b - a).slice(0, MAX_LINE_COMMENT_REVIEWS);
      const batches = await Promise.all(ids.map((id) => api.getJson(`${repoPath}/pulls/${number}/reviews/${id}/comments`, {}, z.array(reviewCommentSchema).max(500), { allowMissing: true })));
      const out: CodeLineComment[] = [];
      batches.forEach((rows, index) => {
        for (const row of rows ?? []) {
          const path = cleanRepoPath(row.path);
          if (!path) continue;
          const newLine = row.position ?? 0;
          const oldLine = row.original_position ?? 0;
          if (newLine <= 0 && oldLine <= 0) continue;
          const reviewId = row.pull_request_review_id ?? ids[index];
          // The excerpt ends with the commented line; its first character is the diff marker.
          const hunkLines = (row.diff_hunk ?? "").replace(/\r/g, "").split("\n");
          const last = hunkLines.length > 1 ? hunkLines[hunkLines.length - 1] : null;
          out.push({
            id: row.id,
            reviewId,
            login: row.user?.login ?? "unknown",
            body: row.body,
            path,
            side: newLine > 0 ? "new" : "old",
            line: newLine > 0 ? newLine : oldLine,
            commitId: reviewCommits[reviewId] ?? row.commit_id ?? null,
            lineText: last !== null && /^[ +-]/.test(last) ? last.slice(1) : null,
            createdAt: row.created_at ?? null,
            resolved: Boolean(row.resolver),
          });
        }
      });
      return out.sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? "") || a.id - b.id);
    },

    /** Leaves one comment on a diff line, as a single-comment review on `commitId`. */
    async addLineComment(number: number, input: { path: string; side: "new" | "old"; line: number; body: string; commitId: string }): Promise<{ reviewId: number | null }> {
      checkNumber(number);
      const path = cleanRepoPath(input.path);
      if (!path || !Number.isInteger(input.line) || input.line < 1 || input.line > 1_000_000 || !COMMIT_SHA.test(input.commitId)) throw new Error("forgejo_not_found");
      const result = await api.write("POST", `${repoPath}/pulls/${number}/reviews`, {
        event: "COMMENT",
        body: "",
        commit_id: input.commitId,
        comments: [{ path, body: input.body, ...(input.side === "new" ? { new_position: input.line } : { old_position: input.line }) }],
      });
      const id = result && typeof result === "object" && typeof (result as { id?: unknown }).id === "number" ? (result as { id: number }).id : null;
      return { reviewId: id };
    },

    /** Commits on `head` that aren't on `base`, oldest first. Null when either branch is missing. */
    async compare(base: string, head: string): Promise<CodeCompare | null> {
      const safeBase = cleanRef(base);
      const safeHead = cleanRef(head);
      if (!safeBase || !safeHead) return null;
      const row = await api.getJson(`${repoPath}/compare/${encodePath(safeBase)}...${encodePath(safeHead)}`, {}, compareSchema, { allowMissing: true, limit: 8 * 1024 * 1024 });
      if (!row) return null;
      // The server lists them newest first, like `git log`; V19 shows them in the order they were made.
      const commits = (row.commits ?? []).slice(0, MAX_COMPARE_COMMITS).map(toCommit).reverse();
      return { totalCommits: row.total_commits ?? commits.length, commits };
    },

    /** One commit's unified diff, or null when it's larger than V19 shows. */
    async getCommitDiff(sha: string): Promise<string | null> {
      if (!COMMIT_SHA.test(sha)) throw new Error("forgejo_not_found");
      return api.getText(`${repoPath}/git/commits/${sha}.diff`, {}, MAX_DIFF_BYTES);
    },

    async createPull(input: { base: string; head: string; title: string; body: string }): Promise<{ number: number; htmlUrl: string }> {
      const base = cleanRef(input.base);
      const head = cleanRef(input.head);
      if (!base || !head || base === head) throw new Error("forgejo_conflict");
      const result = await api.write("POST", `${repoPath}/pulls`, { base, head, title: input.title.slice(0, 255), body: input.body.slice(0, 65_536) });
      const parsed = createdPullSchema.safeParse(result);
      if (!parsed.success) throw new Error("forgejo_api_failed");
      return { number: parsed.data.number, htmlUrl: parsed.data.html_url };
    },

    /** Issues only (never pull requests), newest activity first. Label names and text filter on the server. */
    async listIssues(state: "open" | "closed" | "all", page = 1, filter: { q?: string; labels?: string[]; milestone?: string; assignee?: string } = {}): Promise<CodeIssue[]> {
      const query: Record<string, string> = { type: "issues", state, limit: String(ISSUES_PER_PAGE), page: String(Math.max(1, Math.min(200, page))) };
      const q = (filter.q ?? "").trim().slice(0, 100);
      if (q) query.q = q;
      const labels = (filter.labels ?? []).filter((label) => label && label.length <= 255 && !label.includes(",")).slice(0, 10);
      if (labels.length) query.labels = labels.join(",");
      const milestone = (filter.milestone ?? "").trim();
      if (milestone && milestone.length <= 255 && !milestone.includes(",")) query.milestones = milestone;
      const assignee = (filter.assignee ?? "").trim();
      if (assignee && SEGMENT.test(assignee)) query.assigned_by = assignee;
      const rows = await api.getJson(`${repoPath}/issues`, query, z.array(issueSchema).max(ISSUES_PER_PAGE * 2));
      return (rows ?? []).filter((row) => !row.pull_request && sameServer(row.html_url)).map(toIssue);
    },

    /** One issue; null when it doesn't exist or is a pull request. */
    async getIssue(number: number): Promise<CodeIssue | null> {
      checkNumber(number);
      const row = await api.getJson(`${repoPath}/issues/${number}`, {}, issueSchema, { allowMissing: true });
      if (!row || row.pull_request || !sameServer(row.html_url)) return null;
      return toIssue(row);
    },

    /** Comments, closes, reopens, labels, assignees, milestones and references on an issue, oldest first. */
    async listIssueTimeline(number: number): Promise<CodeIssueEvent[]> {
      checkNumber(number);
      const rows = await api.getJson(`${repoPath}/issues/${number}/timeline`, { limit: "200", page: "1" }, z.array(timelineSchema).max(400));
      const out: CodeIssueEvent[] = [];
      for (const row of rows ?? []) {
        const login = row.user?.login ?? "unknown";
        const at = row.created_at ?? null;
        if (row.type === "comment") out.push({ kind: "comment", id: row.id, login, body: row.body ?? "", at });
        else if (row.type === "close" || row.type === "reopen") out.push({ kind: row.type === "close" ? "closed" : "reopened", id: row.id, login, at });
        else if (row.type === "label" && row.label) out.push({ kind: row.body === "1" ? "labeled" : "unlabeled", id: row.id, login, at, label: { name: row.label.name, color: row.label.color ?? null } });
        else if (row.type === "assignees" && row.assignee) out.push({ kind: row.removed_assignee ? "unassigned" : "assigned", id: row.id, login, at, assignee: row.assignee.login });
        else if (row.type === "milestone" && (row.milestone || row.old_milestone)) out.push(row.milestone ? { kind: "milestoned", id: row.id, login, at, milestone: row.milestone.title } : { kind: "demilestoned", id: row.id, login, at, milestone: row.old_milestone?.title ?? "" });
        else if ((row.type === "comment_ref" || row.type === "issue_ref" || row.type === "pull_ref" || row.type === "commit_ref") && row.ref_issue) {
          out.push({ kind: "referenced", id: row.id, login, at, ref: { number: row.ref_issue.number, title: row.ref_issue.title, isPull: Boolean(row.ref_issue.pull_request), state: row.ref_issue.state ?? "open" } });
        }
      }
      return out;
    },

    async listLabels(): Promise<CodeLabel[]> {
      const rows = await api.getJson(`${repoPath}/labels`, { limit: "100", page: "1" }, z.array(repoLabelSchema).max(200));
      return (rows ?? []).map((row) => ({ id: row.id, name: row.name, color: row.color ?? null, description: row.description ?? "" }));
    },

    async createIssue(input: { title: string; body: string; labelIds: number[]; assignees?: string[]; milestoneId?: number | null }): Promise<{ number: number }> {
      const result = await api.write("POST", `${repoPath}/issues`, {
        title: input.title.slice(0, 255),
        body: input.body.slice(0, 65_536),
        labels: input.labelIds.filter((id) => Number.isInteger(id) && id > 0).slice(0, 20),
        ...(input.assignees?.length ? { assignees: input.assignees.filter((login) => SEGMENT.test(login)).slice(0, 10) } : {}),
        ...(input.milestoneId && Number.isInteger(input.milestoneId) && input.milestoneId > 0 ? { milestone: input.milestoneId } : {}),
      });
      const number = result && typeof result === "object" && typeof (result as { number?: unknown }).number === "number" ? (result as { number: number }).number : null;
      if (number === null) throw new Error("forgejo_api_failed");
      return { number };
    },

    async setIssueState(number: number, state: "open" | "closed"): Promise<void> {
      checkNumber(number);
      await api.write("PATCH", `${repoPath}/issues/${number}`, { state });
    },

    /** Replaces the issue's labels with exactly these. */
    async setIssueLabels(number: number, labelIds: number[]): Promise<void> {
      checkNumber(number);
      await api.write("PUT", `${repoPath}/issues/${number}/labels`, { labels: labelIds.filter((id) => Number.isInteger(id) && id > 0).slice(0, 20) });
    },

    /** Asks these server users (and teams) to review the pull request. */
    async requestReviewers(number: number, logins: string[], teams: string[] = []): Promise<void> {
      checkNumber(number);
      const reviewers = logins.filter((login) => SEGMENT.test(login)).slice(0, 15);
      const teamReviewers = teams.filter((team) => SEGMENT.test(team)).slice(0, 15);
      if (!reviewers.length && !teamReviewers.length) return;
      await api.write("POST", `${repoPath}/pulls/${number}/requested_reviewers`, { reviewers, team_reviewers: teamReviewers });
    },

    /** Withdraws a review request. */
    async removeReviewRequest(number: number, logins: string[], teams: string[] = []): Promise<void> {
      checkNumber(number);
      const reviewers = logins.filter((login) => SEGMENT.test(login)).slice(0, 15);
      const teamReviewers = teams.filter((team) => SEGMENT.test(team)).slice(0, 15);
      if (!reviewers.length && !teamReviewers.length) return;
      await api.write("DELETE", `${repoPath}/pulls/${number}/requested_reviewers`, { reviewers, team_reviewers: teamReviewers });
    },

    /** People who can be assigned to issues and pull requests here. */
    async listAssignees(): Promise<string[]> {
      const rows = await api.getJson(`${repoPath}/assignees`, {}, z.array(userSchema).max(500));
      return (rows ?? []).map((row) => row.login);
    },

    async listMilestones(state: "open" | "closed" | "all" = "open"): Promise<CodeMilestone[]> {
      const rows = await api.getJson(`${repoPath}/milestones`, { state, limit: "50", page: "1" }, z.array(milestoneSchema).max(100));
      return (rows ?? []).map((row) => ({
        id: row.id,
        title: row.title,
        description: row.description ?? "",
        state: row.state === "closed" ? "closed" : "open",
        openIssues: row.open_issues ?? 0,
        closedIssues: row.closed_issues ?? 0,
        dueOn: row.due_on ?? null,
      }));
    },

    /** Replaces the issue's assignees with exactly these logins (empty clears them). */
    async setIssueAssignees(number: number, logins: string[]): Promise<void> {
      checkNumber(number);
      await api.write("PATCH", `${repoPath}/issues/${number}`, { assignees: logins.filter((login) => SEGMENT.test(login)).slice(0, 10) });
    },

    /** Sets the issue's milestone; 0 removes it. */
    async setIssueMilestone(number: number, milestoneId: number): Promise<void> {
      checkNumber(number);
      if (!Number.isInteger(milestoneId) || milestoneId < 0) throw new Error("forgejo_not_found");
      await api.write("PATCH", `${repoPath}/issues/${number}`, { milestone: milestoneId });
    },

    /** The blob sha of any file (text, binary or large) on `ref`, for deleting it; null when it isn't a file. */
    async fileSha(ref: string, path: string): Promise<string | null> {
      const clean = cleanRepoPath(path);
      const safeRef = cleanRef(ref);
      if (!clean || !safeRef) return null;
      const parent = clean.includes("/") ? clean.slice(0, clean.lastIndexOf("/")) : "";
      const target = parent ? `${repoPath}/contents/${encodePath(parent)}` : `${repoPath}/contents`;
      const rows = await api.getJson(target, { ref: safeRef }, z.union([z.array(entrySchema).max(5000), entrySchema]), { allowMissing: true });
      if (!rows || !Array.isArray(rows)) return null;
      const row = rows.find((entry) => entry.path === clean && entry.type === "file");
      return row?.sha && /^[0-9a-f]{40,64}$/i.test(row.sha) ? row.sha : null;
    },

    /** Issue templates on the default branch (`.forgejo`, `.gitea` or `.github` ISSUE_TEMPLATE folders). */
    async listIssueTemplates(): Promise<CodeIssueTemplate[]> {
      const rows = await api.getJson(`${repoPath}/issue_templates`, {}, z.array(issueTemplateSchema).max(50).nullable(), { allowMissing: true });
      return (rows ?? []).map((row) => ({
        name: row.name,
        about: row.about ?? "",
        title: row.title ?? "",
        labels: (row.labels ?? []).filter((label) => typeof label === "string").slice(0, 20),
        fileName: row.file_name ?? "",
        content: row.content ?? "",
        fields: (row.body ?? []).flatMap((field): CodeIssueFormField[] => {
          const type = field.type;
          if (type !== "markdown" && type !== "textarea" && type !== "input" && type !== "dropdown" && type !== "checkboxes") return [];
          const attributes = (field.attributes ?? {}) as Record<string, unknown>;
          const text = (key: string) => (typeof attributes[key] === "string" ? (attributes[key] as string).slice(0, 4000) : "");
          const options = Array.isArray(attributes.options)
            ? (attributes.options as unknown[]).slice(0, 50).flatMap((option) => (typeof option === "string" ? [{ label: option.slice(0, 500), required: false }] : option && typeof option === "object" && typeof (option as { label?: unknown }).label === "string" ? [{ label: String((option as { label: string }).label).slice(0, 500), required: (option as { required?: unknown }).required === true }] : []))
            : [];
          return [{
            type,
            id: typeof field.id === "string" ? field.id.slice(0, 100) : "",
            label: text("label"),
            description: text("description"),
            placeholder: text("placeholder"),
            value: text("value"),
            options,
            multiple: attributes.multiple === true,
            required: (field.validations as { required?: unknown } | null | undefined)?.required === true,
          }];
        }),
      }));
    },

    async createLabel(input: { name: string; color: string; description?: string }): Promise<{ id: number }> {
      const color = /^#?[0-9a-f]{6}$/i.test(input.color) ? (input.color.startsWith("#") ? input.color : `#${input.color}`) : "#6b7280";
      const result = await api.write("POST", `${repoPath}/labels`, { name: input.name.slice(0, 50), color, description: (input.description ?? "").slice(0, 200) });
      const id = result && typeof result === "object" && typeof (result as { id?: unknown }).id === "number" ? (result as { id: number }).id : null;
      if (id === null) throw new Error("forgejo_api_failed");
      return { id };
    },

    /** A text file on `branch` with the blob sha the server needs to change it; null when it isn't an editable text file. */
    async readFileForEdit(branch: string, path: string): Promise<{ text: string; sha: string } | null> {
      const clean = cleanRepoPath(path);
      const safeRef = cleanRef(branch);
      if (!clean || !safeRef) return null;
      const row = await api.getJson(`${repoPath}/contents/${encodePath(clean)}`, { ref: safeRef }, z.union([editableFileSchema, z.array(entrySchema).max(5000)]), { allowMissing: true, limit: Math.ceil(MAX_FILE_BYTES * 1.5) + 64 * 1024 })
        .catch((error: unknown) => {
          if (error instanceof Error && /too_large|limit|too large|exceed/i.test(error.message)) return null;
          throw error;
        });
      if (!row || Array.isArray(row) || row.type !== "file" || (row.size ?? 0) > MAX_FILE_BYTES || typeof row.content !== "string" || row.encoding !== "base64") return null;
      const bytes = decodeBase64(row.content);
      if (looksBinary(bytes)) return null;
      return { text: new TextDecoder("utf-8").decode(bytes), sha: row.sha };
    },

    /**
     * Commits a new version of one file to `branch`. The server refuses
     * (conflict) when the file changed since `sha` was read.
     */
    async updateFile(input: { branch: string; path: string; sha: string; text: string; message: string }): Promise<{ commitSha: string | null }> {
      const clean = cleanRepoPath(input.path);
      const branch = cleanRef(input.branch);
      if (!clean || !branch || !/^[0-9a-f]{40,64}$/i.test(input.sha)) throw new Error("forgejo_conflict");
      const result = await api.write("PUT", `${repoPath}/contents/${encodePath(clean)}`, { branch, sha: input.sha, content: base64Text(input.text), message: input.message.slice(0, 10_000) });
      const commit = result && typeof result === "object" ? (result as { commit?: { sha?: unknown } }).commit : undefined;
      return { commitSha: typeof commit?.sha === "string" && COMMIT_SHA.test(commit.sha) ? commit.sha : null };
    },

    /**
     * One commit that changes several files on `branch`, or on a new branch
     * `newBranch` started from `branch`. The server refuses (conflict) when
     * any file changed since its sha was read. `author` is shown as the
     * commit's author; V19's account stays the committer.
     */
    async changeFiles(input: { branch: string; newBranch?: string; changes: CodeFileChange[]; message: string; author?: { name: string; email: string } }): Promise<{ commitSha: string | null }> {
      const branch = cleanRef(input.branch);
      const newBranch = input.newBranch ? cleanRef(input.newBranch) : null;
      if (!branch || (input.newBranch && !newBranch) || input.changes.length === 0 || input.changes.length > 50) throw new Error("forgejo_conflict");
      const files = input.changes.map((change) => {
        const path = cleanRepoPath(change.path);
        if (!path || (change.operation !== "create" && !/^[0-9a-f]{40,64}$/i.test(change.sha))) throw new Error("forgejo_conflict");
        if (change.operation === "delete") return { operation: "delete", path, sha: change.sha };
        if (change.operation === "create") return { operation: "create", path, content: base64Text(change.text) };
        const fromPath = change.fromPath ? cleanRepoPath(change.fromPath) : null;
        if (change.fromPath && !fromPath) throw new Error("forgejo_conflict");
        return { operation: "update", path, sha: change.sha, content: base64Text(change.text), ...(fromPath && fromPath !== path ? { from_path: fromPath } : {}) };
      });
      const author = input.author && input.author.name.trim() && /^[^\s@<>]{1,200}@[^\s@<>]{1,200}$/.test(input.author.email) ? { name: input.author.name.trim().slice(0, 120), email: input.author.email } : undefined;
      const result = await api.write("POST", `${repoPath}/contents`, {
        branch,
        ...(newBranch ? { new_branch: newBranch } : {}),
        message: input.message.slice(0, 10_000),
        files,
        ...(author ? { author } : {}),
      });
      const commit = result && typeof result === "object" ? (result as { commit?: { sha?: unknown } }).commit : undefined;
      return { commitSha: typeof commit?.sha === "string" && COMMIT_SHA.test(commit.sha) ? commit.sha : null };
    },

    /**
     * Merges only if the pull request's head is still `headSha`: the server
     * refuses the merge (conflict) when someone pushed after V19 checked it.
     */
    async mergePull(number: number, input: { style: MergeStyle; headSha: string; title?: string; message?: string; deleteBranch?: boolean }): Promise<void> {
      checkNumber(number);
      if (!COMMIT_SHA.test(input.headSha) || !MERGE_STYLES.includes(input.style)) throw new Error("forgejo_conflict");
      await api.write("POST", `${repoPath}/pulls/${number}/merge`, {
        Do: input.style,
        head_commit_id: input.headSha,
        ...(input.title ? { MergeTitleField: input.title.slice(0, 255) } : {}),
        ...(input.message ? { MergeMessageField: input.message.slice(0, 10_000) } : {}),
        delete_branch_after_merge: Boolean(input.deleteBranch),
      });
    },
  };
}

export type ForgejoCodeClient = ReturnType<typeof createForgejoCodeClient>;
