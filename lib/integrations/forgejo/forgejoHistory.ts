import "server-only";

import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { COMMIT_SHA, forgejoErrorCode, type ForgejoApiError } from "./forgejoApi";
import { openCodeRepository } from "./forgejoCode";
import { cleanRef, type CodeBranch, type CodeCommit, type CodeCommitDetail, type CodeRelease, type CodeRepository, type CodeStatus, type CodeTag } from "./forgejoCodeClient";
import { branchDeleteBlock, rollupState, sortBranches, type BranchRow, type RollupState } from "./history";
import { withServerKey } from "./historyRules";
import { parseUnifiedDiff, type ParsedDiff } from "./unifiedDiff";

/**
 * V19 Code history: commit lists (optionally for one path), a single commit
 * with its diff and checks, branches with ahead/behind, tags and releases,
 * and deleting or restoring a branch (audited).
 */

export const COMMITS_PER_PAGE = 30;
const BRANCH_COMPARE_LIMIT = 40;
export const BRANCH_DELETED_KIND = "forgejo.branch_deleted";
export const BRANCH_RESTORED_KIND = "forgejo.branch_restored";

type OpenError = "forgejo_not_connected" | "repository_not_registered";
type Loaded<T> = { ok: true; data: T } | { ok: false; error: OpenError | ForgejoApiError };

/** Runs `work` over items, at most `limit` at a time. */
async function pool<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const at = next++; out[at] = await work(items[at]); }
  }));
  return out;
}

export interface CommitHistory {
  meta: CodeRepository;
  ref: string;
  path: string;
  branches: CodeBranch[];
  commits: CodeCommit[];
  checks: Record<string, RollupState>;
  page: number;
  hasMore: boolean;
  total: number | null;
  /** False when the server couldn't check signatures for this page (the list is shown without badges). */
  signaturesRead: boolean;
}

export async function loadCommitHistory(organizationId: string, owner: string, name: string, input: { ref?: string; path?: string; page?: number }): Promise<Loaded<CommitHistory> | { ok: false; error: "ref_not_found" }> {
  const opened = await openCodeRepository(organizationId, owner, name);
  if (!opened.ok) return opened;
  const { client } = opened;
  try {
    const meta = await client.getRepository();
    if (!meta) return { ok: false, error: "forgejo_not_found" };
    const ref = cleanRef(input.ref ?? "") ?? meta.defaultBranch;
    const path = (input.path ?? "").replace(/^\/+|\/+$/g, "").slice(0, 1024);
    const page = Math.max(1, Math.min(1000, Math.floor(input.page ?? 1) || 1));
    const [branches, listed, total, serverKey] = await Promise.all([
      client.listBranches().catch(() => []),
      client.listCommits(ref, COMMITS_PER_PAGE, path || undefined, page, { signatures: true })
        .then((rows) => ({ rows, signaturesRead: true }))
        .catch(() => client.listCommits(ref, COMMITS_PER_PAGE, path || undefined, page).then((rows) => ({ rows, signaturesRead: false }))),
      path ? Promise.resolve(null) : client.countCommits(ref).catch(() => null),
      client.serverSigningKey().catch(() => ({ signs: null, keyIds: null })),
    ]);
    const commits = listed.rows.map((commit) => (commit.verified === undefined ? commit : { ...commit, verified: withServerKey(commit.verified, serverKey.keyIds) }));
    if (commits.length === 0 && page === 1 && !path && !branches.some((branch) => branch.name === ref) && !COMMIT_SHA.test(ref)) return { ok: false, error: "ref_not_found" };
    const statuses = await pool(commits, 6, (commit) => client.readStatuses(commit.sha).catch(() => [] as CodeStatus[]));
    const checks = Object.fromEntries(commits.map((commit, index) => [commit.sha, rollupState(statuses[index])]));
    return { ok: true, data: { meta, ref, path, branches, commits, checks, page, hasMore: commits.length === COMMITS_PER_PAGE, total, signaturesRead: listed.signaturesRead } };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export interface CommitView {
  meta: CodeRepository;
  commit: CodeCommitDetail;
  diff: ParsedDiff | null;
  statuses: CodeStatus[];
  pull: { number: number; title: string } | null;
  remoteUrl: string;
}

export async function loadCommitView(organizationId: string, owner: string, name: string, sha: string): Promise<Loaded<CommitView>> {
  const opened = await openCodeRepository(organizationId, owner, name);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    if (!COMMIT_SHA.test(sha)) return { ok: false, error: "forgejo_not_found" };
    const [meta, found, serverKey] = await Promise.all([client.getRepository(), client.getCommit(sha), client.serverSigningKey().catch(() => ({ signs: null, keyIds: null }))]);
    if (!meta || !found) return { ok: false, error: "forgejo_not_found" };
    const commit = { ...found, verified: withServerKey(found.verified, serverKey.keyIds) };
    const [diffText, statuses, pull] = await Promise.all([
      client.getCommitDiff(commit.sha).catch(() => null),
      client.readStatuses(commit.sha).catch(() => [] as CodeStatus[]),
      client.pullForCommit(commit.sha),
    ]);
    return { ok: true, data: { meta, commit, diff: diffText === null ? null : parseUnifiedDiff(diffText), statuses, pull, remoteUrl: registered.remoteUrl } };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export async function loadBranches(organizationId: string, owner: string, name: string): Promise<Loaded<{ meta: CodeRepository; branches: BranchRow[]; compared: boolean; tags: string[] }>> {
  const opened = await openCodeRepository(organizationId, owner, name);
  if (!opened.ok) return opened;
  const { client } = opened;
  try {
    const meta = await client.getRepository();
    if (!meta) return { ok: false, error: "forgejo_not_found" };
    const [branches, pulls, tags] = await Promise.all([client.listBranches(), client.listPulls("open", 1).catch(() => []), client.listTags(1).catch(() => [] as CodeTag[])]);
    const rows: BranchRow[] = sortBranches(branches.map((branch) => {
      const pull = pulls.find((row) => row.headRef === branch.name && (!row.headRepo || row.headRepo.toLowerCase() === `${owner}/${name}`.toLowerCase()));
      return { ...branch, isDefault: branch.name === meta.defaultBranch, ahead: null, behind: null, pull: pull ? { number: pull.number, title: pull.title, state: "open" as const } : null };
    }));
    // Ahead/behind the default branch for the most recent branches (two counts each).
    const compared = rows.filter((row) => !row.isDefault).slice(0, BRANCH_COMPARE_LIMIT);
    await pool(compared, 6, async (row) => {
      const [ahead, behind] = await Promise.all([client.countCommits(row.name, meta.defaultBranch).catch(() => null), client.countCommits(meta.defaultBranch, row.name).catch(() => null)]);
      row.ahead = ahead;
      row.behind = behind;
    });
    return { ok: true, data: { meta, branches: rows, compared: rows.length - 1 <= BRANCH_COMPARE_LIMIT, tags: tags.map((tag) => tag.name) } };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

export async function loadReleases(organizationId: string, owner: string, name: string, tab: "releases" | "tags", page: number): Promise<Loaded<{ meta: CodeRepository; releases: CodeRelease[]; tags: CodeTag[]; branches: string[]; hasMore: boolean }>> {
  const opened = await openCodeRepository(organizationId, owner, name);
  if (!opened.ok) return opened;
  const { client } = opened;
  try {
    const meta = await client.getRepository();
    if (!meta) return { ok: false, error: "forgejo_not_found" };
    const safePage = Math.max(1, Math.min(200, Math.floor(page) || 1));
    // Tags are listed on both tabs: releases link to their tag's commit.
    const [releases, tags, branches] = await Promise.all([tab === "releases" ? client.listReleases(safePage) : Promise.resolve([]), client.listTags(tab === "tags" ? safePage : 1), client.listBranches().catch(() => [] as CodeBranch[])]);
    return { ok: true, data: { meta, releases, tags, branches: branches.map((branch) => branch.name), hasMore: tab === "releases" ? releases.length === 20 : tags.length === 50 } };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/**
 * Deletes a branch from V19. Refuses the default branch, protected branches
 * and branches with an open pull request, and only deletes the exact commit
 * the reviewer saw. The audit entry keeps the commit so the branch can be restored.
 */
export async function deleteBranchFromV19(input: { organizationId: string; userId: string; repository: string; branch: string; sha: string; fetchImpl?: typeof fetch }): Promise<{ ok: true } | { ok: false; error: OpenError | ForgejoApiError | "branch_not_found" | "branch_protected" | "default_branch" | "branch_has_open_pull" | "head_changed" }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const branch = cleanRef(input.branch);
    const [meta, branches, pulls] = await Promise.all([client.getRepository(), client.listBranches(), client.listPulls("open", 1)]);
    const row = branches.find((candidate) => candidate.name === branch);
    if (!meta || !row || !branch) return { ok: false, error: "branch_not_found" };
    const pull = pulls.find((candidate) => candidate.headRef === branch && (!candidate.headRepo || candidate.headRepo.toLowerCase() === `${registered.owner}/${registered.name}`.toLowerCase()));
    const block = branchDeleteBlock({ isDefault: branch === meta.defaultBranch, protected: row.protected, pull: pull ? { number: pull.number, title: pull.title, state: "open" } : null });
    if (block) return { ok: false, error: block };
    if (row.sha !== input.sha) return { ok: false, error: "head_changed" };
    await client.deleteBranch(branch);
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: BRANCH_DELETED_KIND,
      subjectKind: "repository",
      subjectId: registered.id,
      summary: `Deleted branch ${branch} of ${registered.owner}/${registered.name} at ${row.sha?.slice(0, 7) ?? "unknown"}`,
      actorUserId: input.userId,
      detailJson: { branch, sha: row.sha },
    }).catch(() => undefined);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}

/** Re-creates a deleted branch at the commit it pointed to. Refuses a name that already exists. */
export async function restoreBranchFromV19(input: { organizationId: string; userId: string; repository: string; branch: string; sha: string; fetchImpl?: typeof fetch }): Promise<{ ok: true } | { ok: false; error: OpenError | ForgejoApiError | "branch_exists" | "branch_not_found" }> {
  const [owner, name] = input.repository.split("/");
  const opened = await openCodeRepository(input.organizationId, owner ?? "", name ?? "", input.fetchImpl);
  if (!opened.ok) return opened;
  const { client, registered } = opened;
  try {
    const branch = cleanRef(input.branch);
    if (!branch || !COMMIT_SHA.test(input.sha)) return { ok: false, error: "branch_not_found" };
    const [branches, commit] = await Promise.all([client.listBranches(), client.getCommit(input.sha)]);
    if (branches.some((row) => row.name === branch)) return { ok: false, error: "branch_exists" };
    if (!commit) return { ok: false, error: "branch_not_found" };
    await client.createBranch(branch, commit.sha);
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId,
      kind: BRANCH_RESTORED_KIND,
      subjectKind: "repository",
      subjectId: registered.id,
      summary: `Restored branch ${branch} of ${registered.owner}/${registered.name} at ${commit.sha.slice(0, 7)}`,
      actorUserId: input.userId,
      detailJson: { branch, sha: commit.sha },
    }).catch(() => undefined);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: forgejoErrorCode(error) };
  }
}
