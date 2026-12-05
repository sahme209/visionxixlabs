import "server-only";

import { z } from "zod";
import { createForgejoApi, COMMIT_SHA } from "./forgejoApi";
import { loadCodeWorkspace } from "./forgejoCode";
import { createForgejoCodeClient } from "./forgejoCodeClient";
import type { ForgejoCredential } from "./forgejoServer";
import { parseCodeQuery, repoMatches, searchCode, type CodeResult, type ParsedQuery, type SearchableRepo } from "./codeSearch";
import { readTarGz, type ArchiveFile } from "./tarArchive";
import { WORKSPACE_REPO_LIMIT } from "./forgejoWorkspace";

/**
 * Search across every V19 Code repository in the workspace: code on each
 * default branch, pull requests and issues.
 *
 * Code: the server has no code-search API, so V19 reads each repository's
 * snapshot (`/archive/{sha}.tar.gz`) once per commit, keeps it in memory and
 * searches it. A new commit on the default branch replaces the copy.
 */

export const MAX_ARCHIVE_DOWNLOAD = 25 * 1024 * 1024;
const CACHE_CHAR_BUDGET = 150 * 1024 * 1024;

interface CachedSnapshot { key: string; files: ArchiveFile[]; chars: number; truncated: boolean; skipped: number }
const cache = new Map<string, CachedSnapshot>();

function remember(entry: CachedSnapshot) {
  cache.delete(entry.key);
  cache.set(entry.key, entry);
  let total = 0;
  for (const value of cache.values()) total += value.chars;
  for (const [key, value] of cache) {
    if (total <= CACHE_CHAR_BUDGET || cache.size <= 1) break;
    cache.delete(key);
    total -= value.chars;
  }
}

/** For tests. */
export function clearSearchCache() {
  cache.clear();
}

async function snapshot(credential: ForgejoCredential, owner: string, name: string, sha: string, fetchImpl?: typeof fetch): Promise<CachedSnapshot | "too_large"> {
  const key = `${credential.baseUrl}|${owner}/${name}@${sha}`.toLowerCase();
  const hit = cache.get(key);
  if (hit) { remember(hit); return hit; }
  const api = createForgejoApi(credential, fetchImpl ? { fetchImpl } : {});
  const bytes = await api.getBytes(`/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/archive/${sha}.tar.gz`, {}, MAX_ARCHIVE_DOWNLOAD);
  if (!bytes) return "too_large";
  let contents;
  try { contents = readTarGz(bytes); } catch (error) { if (error instanceof Error && error.message === "archive_too_large") return "too_large"; throw error; }
  const entry = { key, files: contents.files, chars: contents.files.reduce((sum, file) => sum + file.text.length + file.path.length, 0), truncated: contents.truncated, skipped: contents.skipped.binary + contents.skipped.large };
  remember(entry);
  return entry;
}

export interface CodeSearchOutcome {
  results: CodeResult[];
  filesSearched: number;
  totalFiles: number;
  truncated: boolean;
  repositories: number;
  /** Repositories the server didn't answer for. */
  unreachable: string[];
  /** Repositories whose snapshot is too big to search here. */
  tooLarge: string[];
  /** Repositories only partly read (file limits). */
  partial: string[];
  ms: number;
}

export async function searchWorkspaceCode(organizationId: string, input: string, fetchImpl?: typeof fetch): Promise<{ ok: true; data: CodeSearchOutcome } | { ok: false; error: Exclude<ParsedQuery, { ok: true }>["error"] | "forgejo_not_connected" }> {
  const parsed = parseCodeQuery(input);
  if (!parsed.ok) return parsed;
  const started = Date.now();
  const workspace = await loadCodeWorkspace(organizationId);
  if (!workspace) return { ok: false, error: "forgejo_not_connected" };
  const repos = workspace.repositories.slice(0, WORKSPACE_REPO_LIMIT).filter((repo) => repoMatches(parsed.query, repo.owner, repo.name));
  const unreachable: string[] = [];
  const tooLarge: string[] = [];
  const partial: string[] = [];
  const searchable: SearchableRepo[] = [];
  // Four repositories at a time keeps memory and the server's load in check.
  for (let i = 0; i < repos.length; i += 4) {
    const batch = await Promise.all(repos.slice(i, i + 4).map(async (repo) => {
      const full = `${repo.owner}/${repo.name}`;
      try {
        const client = createForgejoCodeClient(workspace.credential, { owner: repo.owner, name: repo.name }, fetchImpl ? { fetchImpl } : {});
        const meta = await client.getRepository();
        if (!meta) { unreachable.push(full); return null; }
        const branch = (await client.listBranches()).find((row) => row.name === meta.defaultBranch);
        const sha = branch?.sha ?? "";
        if (!COMMIT_SHA.test(sha)) return null; // empty repository
        const snap = await snapshot(workspace.credential, repo.owner, repo.name, sha, fetchImpl);
        if (snap === "too_large") { tooLarge.push(full); return null; }
        if (snap.truncated) partial.push(full);
        return { owner: repo.owner, name: repo.name, ref: meta.defaultBranch, files: snap.files } satisfies SearchableRepo;
      } catch {
        unreachable.push(full);
        return null;
      }
    }));
    for (const row of batch) if (row) searchable.push(row);
  }
  const found = searchCode(parsed.query, searchable);
  return { ok: true, data: { ...found, repositories: repos.length, unreachable: unreachable.sort(), tooLarge: tooLarge.sort(), partial: partial.sort(), ms: Date.now() - started } };
}

const issueSearchSchema = z.array(z.object({
  number: z.number().int().positive(),
  title: z.string().max(1000),
  state: z.string().max(20),
  html_url: z.string().max(2000),
  user: z.object({ login: z.string().max(200) }).passthrough().nullish(),
  labels: z.array(z.object({ name: z.string().max(200), color: z.string().max(20).nullish() }).passthrough()).max(50).nullish(),
  comments: z.number().int().nonnegative().nullish(),
  updated_at: z.string().max(40).nullish(),
  pull_request: z.object({ merged: z.boolean().nullish() }).passthrough().nullish(),
  repository: z.object({ owner: z.string().max(255), name: z.string().max(255), full_name: z.string().max(520) }).passthrough(),
}).passthrough()).max(100);

export interface IssueSearchHit {
  owner: string;
  name: string;
  number: number;
  title: string;
  state: "open" | "closed" | "merged";
  author: string;
  labels: Array<{ name: string; color: string }>;
  comments: number;
  updatedAt: string | null;
  kind: "issue" | "pull";
}

/** Pull requests or issues across the workspace's repositories (the server's issue index). */
export async function searchWorkspaceIssues(organizationId: string, input: string, kind: "issue" | "pull", state: "open" | "closed" | "all", fetchImpl?: typeof fetch): Promise<{ ok: true; data: { hits: IssueSearchHit[]; repositories: number } } | { ok: false; error: "empty_query" | "forgejo_not_connected" | "forgejo_api_failed" }> {
  const text = input.trim().slice(0, 200);
  if (!text) return { ok: false, error: "empty_query" };
  const workspace = await loadCodeWorkspace(organizationId);
  if (!workspace) return { ok: false, error: "forgejo_not_connected" };
  const registered = new Set(workspace.repositories.map((repo) => `${repo.owner}/${repo.name}`.toLowerCase()));
  // repo:owner/name narrows to one repository, like code search.
  const repoMatch = /(?:^|\s)repo:(\S+)/i.exec(text);
  const q = text.replace(/(?:^|\s)repo:\S+/gi, " ").trim();
  const api = createForgejoApi(workspace.credential, fetchImpl ? { fetchImpl } : {});
  try {
    const rows = await api.getJson("/api/v1/repos/issues/search", { q, type: kind === "pull" ? "pulls" : "issues", state, limit: "50", page: "1" }, issueSearchSchema);
    const hits = (rows ?? [])
      .filter((row) => registered.has(row.repository.full_name.toLowerCase()))
      .filter((row) => !repoMatch || row.repository.full_name.toLowerCase() === repoMatch[1].toLowerCase() || row.repository.name.toLowerCase() === repoMatch[1].toLowerCase())
      .filter((row) => (kind === "pull") === Boolean(row.pull_request))
      .map((row) => ({
        owner: row.repository.owner,
        name: row.repository.name,
        number: row.number,
        title: row.title.split("\n")[0].slice(0, 300),
        state: (row.pull_request?.merged ? "merged" : row.state === "closed" ? "closed" : "open") as IssueSearchHit["state"],
        author: row.user?.login ?? "",
        labels: (row.labels ?? []).map((label) => ({ name: label.name, color: /^[0-9a-f]{6}$/i.test(label.color ?? "") ? label.color ?? "" : "" })),
        comments: row.comments ?? 0,
        updatedAt: row.updated_at ?? null,
        kind,
      }))
      .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
    return { ok: true, data: { hits, repositories: workspace.repositories.length } };
  } catch {
    return { ok: false, error: "forgejo_api_failed" };
  }
}
