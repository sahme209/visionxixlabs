import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { forgejoErrorCode, type ForgejoApiError } from "./forgejoApi";
import { markThread, openCodeRepository, type RegisteredCodeRepository } from "./forgejoCode";
import { cleanRef, type CodeCommit, type CodeFileChange, type ForgejoCodeClient } from "./forgejoCodeClient";
import { computeBlame, matchLines, splitLines, type BlameResult } from "./blame";
import { assessPullRisk } from "./pullRisk";
import { applySuggestionToText, parseRange, parseSuggestion, suggestionTarget, viaBody } from "./suggestions";
import { parseUnifiedDiff } from "./unifiedDiff";

/**
 * Changing code from V19: editing or adding a file in the browser,
 * applying several review suggestions in one commit, and blame (computed
 * from history, since the server has no blame API). Every change is made
 * with V19's token, names the person as the commit's author, and is
 * recorded in the audit trail.
 */

type OpenError = "forgejo_not_connected" | "repository_not_registered";

function audit(input: { organizationId: string; userId: string; registered: RegisteredCodeRepository; kind: string; summary: string; detail: Record<string, unknown> }) {
  return appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: input.organizationId,
    kind: input.kind,
    subjectKind: "repository",
    subjectId: input.registered.id,
    summary: input.summary,
    actorUserId: input.userId,
    detailJson: input.detail,
  }).catch(() => undefined);
}

/** Lines in `after` that aren't in `before`, for the secret scan. */
export function newLines(path: string, before: string, after: string): Array<{ path: string; line: number; text: string }> {
  const next = splitLines(after);
  const kept = new Set(matchLines(splitLines(before), next).map(([, j]) => j));
  return next.flatMap((text, index) => (kept.has(index) ? [] : [{ path, line: index + 1, text }]));
}

/** Where a change would add something that looks like a secret ("path:line"), or an empty list. */
export function secretsIn(path: string, before: string, after: string): string[] {
  const added = newLines(path, before, after);
  if (added.length === 0) return [];
  const risk = assessPullRisk({ files: [{ path, status: before ? "modified" : "added", additions: added.length, deletions: 0 }], addedLines: added });
  return risk.findings.find((finding) => finding.flag === "possible_secret")?.where ?? [];
}

export type EditFileError =
  | OpenError
  | "branch_not_found"
  | "branch_protected"
  | "branch_exists"
  | "file_not_editable"
  | "file_exists"
  | "file_changed"
  | "nothing_to_change"
  | "secret_in_change"
  | "already_open"
  | ForgejoApiError;

/**
 * Commits an edited, new, renamed (`newPath`) or deleted (`remove`) file. `mode: "commit"` writes to `branch`
 * directly, refused on a protected branch; `mode: "pull"` writes to a new
 * branch and opens a pull request into `branch`, so the change goes
 * through review and V19's merge check. Refused when the file changed
 * since it was opened, and when the new lines look like a secret.
 */
export async function editFileFromV19(input: {
  organizationId: string;
  userId: string;
  userName: string;
  userEmail: string | null;
  repository: string;
  branch: string;
  path: string;
  /** Blob sha the editor was opened on; null when adding a new file. */
  sha: string | null;
  text: string;
  /** Saves the file under this path instead (a rename); same as `path` otherwise. */
  newPath?: string;
  /** Deletes the file (any kind of file; `sha` must be its current blob). */
  remove?: boolean;
  message: string;
  mode: "commit" | "pull";
  newBranch?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; commitSha: string | null; branch: string; number: number | null } | { ok: false; error: EditFileError; where?: string[]; number?: number }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const branches = await client.listBranches();
    const target = branches.find((branch) => branch.name === input.branch);
    if (!target) return { ok: false, error: "branch_not_found" };
    if (input.mode === "commit" && target.protected) return { ok: false, error: "branch_protected" };
    const newBranch = input.mode === "pull" ? cleanRef(input.newBranch ?? "") : null;
    if (input.mode === "pull" && (!newBranch || newBranch === input.branch)) return { ok: false, error: "branch_not_found" };
    if (newBranch && branches.some((branch) => branch.name === newBranch)) return { ok: false, error: "branch_exists" };

    const newPath = input.newPath && input.newPath !== input.path ? input.newPath : null;
    let existing: { text: string; sha: string } | null = null;
    let change: CodeFileChange;
    let verb: "Add" | "Update" | "Rename" | "Delete";
    if (input.remove) {
      if (input.sha === null) return { ok: false, error: "file_not_editable" };
      const sha = await client.fileSha(input.branch, input.path);
      if (!sha) return { ok: false, error: "file_not_editable" };
      if (sha !== input.sha) return { ok: false, error: "file_changed" };
      change = { operation: "delete", path: input.path, sha };
      verb = "Delete";
    } else {
      existing = await client.readFileForEdit(input.branch, input.path);
      if (newPath && (input.sha === null || (await client.fileSha(input.branch, newPath)) || (await client.readFile(input.branch, newPath)))) return { ok: false, error: "file_exists" };
      if (input.sha === null) {
        if (existing || (await client.readFile(input.branch, input.path))) return { ok: false, error: "file_exists" };
        change = { operation: "create", path: input.path, text: input.text };
        verb = "Add";
      } else {
        if (!existing) return { ok: false, error: "file_not_editable" };
        if (existing.sha !== input.sha) return { ok: false, error: "file_changed" };
        if (existing.text === input.text && !newPath) return { ok: false, error: "nothing_to_change" };
        change = newPath
          ? { operation: "update", path: newPath, fromPath: input.path, sha: existing.sha, text: input.text }
          : { operation: "update", path: input.path, sha: existing.sha, text: input.text };
        verb = newPath ? "Rename" : "Update";
      }
      const secrets = secretsIn(newPath ?? input.path, existing?.text ?? "", input.text);
      if (secrets.length) return { ok: false, error: "secret_in_change", where: secrets };
    }

    const what = verb === "Rename" ? `${input.path} to ${newPath}` : input.path;
    const title = (input.message.trim() || `${verb} ${what}`).split("\n")[0].slice(0, 200);
    const done = { Add: "Added", Update: "Edited", Rename: "Renamed", Delete: "Deleted" }[verb];
    const message = `${input.message.trim() || title}\n\n${done} in V19 by ${input.userName}.`;
    const author = input.userEmail ? { name: input.userName, email: input.userEmail } : undefined;
    const result = await client.changeFiles({ branch: input.branch, newBranch: newBranch ?? undefined, changes: [change], message, author });
    let number: number | null = null;
    if (newBranch) {
      const body = `${verb === "Delete" ? "Deletes" : verb === "Rename" ? "Renames" : verb === "Add" ? "Adds" : "Changes"} \`${input.path}\`${newPath ? ` to \`${newPath}\`` : ""}.\n\n_Opened in V19 by **${input.userName}**._`;
      number = (await client.createPull({ base: input.branch, head: newBranch, title, body })).number;
    }
    await audit({
      ...input,
      registered,
      kind: `forgejo.file_${{ Add: "added", Update: "edited", Rename: "renamed", Delete: "deleted" }[verb]}`,
      summary: `${done} ${what} on ${registered.owner}/${registered.name}${newBranch ? ` (branch ${newBranch}, pull request #${number})` : ` (${input.branch})`}`,
      detail: { path: input.path, ...(newPath ? { newPath } : {}), branch: newBranch ?? input.branch, base: newBranch ? input.branch : null, number, commitSha: result.commitSha },
    });
    return { ok: true, commitSha: result.commitSha, branch: newBranch ?? input.branch, number };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export type ApplySuggestionsError =
  | OpenError
  | "pull_request_not_found"
  | "pull_request_closed"
  | "head_changed"
  | "fork_branch"
  | "comment_not_found"
  | "no_suggestion"
  | "suggestion_outdated"
  | "suggestions_overlap"
  | "file_not_editable"
  | "nothing_to_change"
  | ForgejoApiError;

export const MAX_BATCH_SUGGESTIONS = 20;

/**
 * Applies several suggestions in one commit, across one or more files.
 * All or nothing: if any suggestion is outdated, overlaps another on the
 * same line, or is already in the code, nothing is committed and the
 * offending comment is named.
 */
export async function applySuggestionsFromV19(input: {
  organizationId: string;
  userId: string;
  userName: string;
  userEmail: string | null;
  repository: string;
  number: number;
  headSha: string;
  items: Array<{ reviewId: number; commentId: number; rootId?: number }>;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; commitSha: string | null; applied: number } | { ok: false; error: ApplySuggestionsError; commentId?: number }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const pull = await client.getPull(input.number);
    if (!pull) return { ok: false, error: "pull_request_not_found" };
    if (pull.state !== "open") return { ok: false, error: "pull_request_closed" };
    if (pull.headSha !== input.headSha) return { ok: false, error: "head_changed" };
    if (pull.headRepo && pull.headRepo.toLowerCase() !== `${registered.owner}/${registered.name}`.toLowerCase()) return { ok: false, error: "fork_branch" };
    const comments = await client.listLineComments(input.number, [...new Set(input.items.map((item) => item.reviewId))]);
    const botLogin = await client.tokenLogin();

    type Planned = { commentId: number; rootId: number; path: string; line: number; lines: string[]; by: string; lineText: string | null; commitId: string | null; body: string; start: number };
    const planned: Planned[] = [];
    for (const item of input.items) {
      const comment = comments.find((row) => row.id === item.commentId);
      if (!comment) return { ok: false, error: "comment_not_found", commentId: item.commentId };
      const suggestion = parseSuggestion(comment.body);
      if (!suggestion) return { ok: false, error: "no_suggestion", commentId: comment.id };
      if (comment.side !== "new") return { ok: false, error: "suggestion_outdated", commentId: comment.id };
      const start = parseRange(viaBody(comment.body)).range?.start ?? comment.line;
      if (planned.some((row) => row.path === comment.path && row.start <= comment.line && start <= row.line)) return { ok: false, error: "suggestions_overlap", commentId: comment.id };
      const via = /^\*\*(.{1,120}?)\*\* \(via V19\):\n\n/.exec(comment.body);
      const by = via && botLogin && comment.login.toLowerCase() === botLogin ? via[1] : comment.login;
      planned.push({ commentId: comment.id, rootId: item.rootId ?? comment.id, path: comment.path, line: comment.line, lines: suggestion.lines, by, lineText: comment.lineText, commitId: comment.commitId, body: comment.body, start });
    }

    const changes: CodeFileChange[] = [];
    for (const path of [...new Set(planned.map((row) => row.path))]) {
      const file = await client.readFileForEdit(pull.headRef, path);
      if (!file) return { ok: false, error: "file_not_editable", commentId: planned.find((row) => row.path === path)?.commentId };
      let text = file.text;
      // Bottom to top, so earlier line numbers stay valid as lines are replaced.
      for (const row of planned.filter((entry) => entry.path === path).sort((a, b) => b.line - a.line)) {
        const target = suggestionTarget(file.text, row.body, row.line, row.lineText, row.commitId === pull.headSha);
        if (!target) return { ok: false, error: "suggestion_outdated", commentId: row.commentId };
        const next = applySuggestionToText(text, target.end, row.lines, target.start);
        if (next === null) return { ok: false, error: "suggestion_outdated", commentId: row.commentId };
        if (row.lines.join("\n") === target.current.join("\n")) return { ok: false, error: "nothing_to_change", commentId: row.commentId };
        text = next;
      }
      if (text !== file.text) changes.push({ operation: "update", path, sha: file.sha, text });
    }
    if (changes.length === 0) return { ok: false, error: "nothing_to_change" };

    const people = [...new Set(planned.map((row) => row.by))];
    const message = `Apply ${planned.length} suggestions from code review\n\n${planned.map((row) => `- ${row.path}:${row.start === row.line ? row.line : `${row.start}-${row.line}`} (from ${row.by})`).join("\n")}\n\nSuggested in #${pull.number} by ${people.join(", ")}. Applied in V19 by ${input.userName}.`;
    const author = input.userEmail ? { name: input.userName, email: input.userEmail } : undefined;
    const result = await client.changeFiles({ branch: pull.headRef, changes, message, author });
    await audit({
      ...input,
      registered,
      kind: "forgejo.pull_suggestions_applied",
      summary: `Applied ${planned.length} suggested changes in ${changes.length} file${changes.length === 1 ? "" : "s"} on ${registered.owner}/${registered.name}#${pull.number}`,
      detail: { number: pull.number, commentIds: planned.map((row) => row.commentId), files: changes.map((change) => change.path), fromSha: pull.headSha, commitSha: result.commitSha },
    });
    for (const row of planned) {
      await markThread({ organizationId: input.organizationId, userId: input.userId, registered, number: pull.number, rootId: row.rootId, resolved: true, why: " by applying its suggestion" });
    }
    return { ok: true, commitSha: result.commitSha, applied: planned.length };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/** Versions read for blame: the file's last this-many commits, across renames. */
export const BLAME_HISTORY = 30;
/** Renames followed back before blame stops. */
export const BLAME_RENAMES = 5;

export interface BlameData extends BlameResult<CodeCommit> {
  commits: number;
  /** "too_large" / "binary" when the file can't be blamed line by line. */
  unavailable: "too_large" | "binary" | null;
  /** Renames followed, newest first: the file was called `from` before `commit`. */
  renames: Array<{ from: string; to: string; commit: CodeCommit }>;
}

/** The path a file had before `commit`, when that commit renamed it to `path`; null otherwise. */
export async function renamedFrom(client: ForgejoCodeClient, commit: CodeCommit, path: string): Promise<string | null> {
  const diff = await client.getCommitDiff(commit.sha).catch(() => null);
  if (!diff) return null;
  const file = parseUnifiedDiff(diff).files.find((row) => row.path === path && row.status === "renamed" && row.previousPath);
  return file?.previousPath ?? null;
}

/**
 * Blame for `path` at `ref`, computed from the file's last {@link BLAME_HISTORY}
 * versions. When the file's history at this path starts with a rename,
 * blame carries on under the old name (up to {@link BLAME_RENAMES} times).
 * Lines older than the versions read are reported as such rather than guessed.
 */
export async function loadBlame(client: ForgejoCodeClient, ref: string, path: string): Promise<BlameData | null> {
  const head = await client.readFile(ref, path);
  if (!head) return null;
  if (head.kind !== "text") return { lines: [], truncated: false, commits: 0, unavailable: head.kind === "binary" ? "binary" : "too_large", renames: [] };
  const versions: Array<{ commit: CodeCommit; text: string | null }> = [];
  const renames: BlameData["renames"] = [];
  let currentPath = path;
  let currentRef = ref;
  let complete = false;
  for (let segment = 0; segment <= BLAME_RENAMES; segment += 1) {
    const remaining = BLAME_HISTORY - versions.length;
    if (remaining <= 0) break;
    const history = (await client.listCommits(currentRef, remaining, currentPath)).filter((commit) => !versions.some((row) => row.commit.sha === commit.sha));
    if (history.length === 0) { complete = versions.length > 0; break; }
    const texts: Array<string | null> = [];
    for (let i = 0; i < history.length; i += 6) {
      const batch = await Promise.all(history.slice(i, i + 6).map((commit, k) => (segment === 0 && i + k === 0
        ? Promise.resolve(head.text)
        : client.readFile(commit.sha, currentPath).then((file) => (file && file.kind === "text" ? file.text : null), () => null))));
      texts.push(...batch);
    }
    history.forEach((commit, index) => versions.push({ commit, text: texts[index] }));
    if (history.length < remaining) {
      // This path's history ends here: either the file was added, or renamed from another path.
      const oldest = history[history.length - 1];
      const from = segment < BLAME_RENAMES ? await renamedFrom(client, oldest, currentPath) : null;
      const parent = oldest.parents?.[0];
      if (from && parent) {
        renames.push({ from, to: currentPath, commit: oldest });
        currentPath = from;
        currentRef = parent;
        continue;
      }
      complete = true;
    }
    break;
  }
  if (versions.length === 0) return { lines: splitLines(head.text).map((text, index) => ({ line: index + 1, text, commit: null })), truncated: true, commits: 0, unavailable: null, renames };
  const result = computeBlame(versions, complete);
  return { ...result, commits: versions.length, unavailable: null, renames };
}
