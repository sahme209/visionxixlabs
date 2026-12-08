/**
 * Commit messages on deployments: the first line of each deployed commit's message and its author, read from
 * GitHub and kept in memory (a commit's message never changes). Pure; safe in the browser.
 *
 * Rules:
 * - Only the title (first non-empty line) is shown, trimmed to 100 characters; the body is never stored.
 * - A commit GitHub couldn't answer for is remembered as unknown for 10 minutes, then asked again; nothing is guessed.
 * - At most 3 branch lists (100 commits each) and 8 single commits are asked for per page load.
 */
export interface CommitInfo { title: string; author: string | null }

export const MAX_BRANCH_LISTS = 3;
export const MAX_SINGLE_LOOKUPS = 8;
export const MISS_TTL_MS = 10 * 60_000;

/** The first non-empty line of a commit message, whitespace collapsed, at most 100 characters. */
export function commitTitle(message: string): string {
  const line = message.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
  return line.length > 100 ? `${line.slice(0, 99).trimEnd()}…` : line;
}

type Entry = { info: CommitInfo | null; until: number };

/** Bounded memory of commit titles by repository and commit; oldest entries go first. */
export class CommitInfoCache {
  private readonly map = new Map<string, Entry>();
  constructor(private readonly max = 5000) {}
  private key(repo: string, sha: string) { return `${repo.toLowerCase()}@${sha}`; }
  /** The info, null for a remembered miss, or undefined when it must be asked for. */
  get(repo: string, sha: string, now: number): CommitInfo | null | undefined {
    const e = this.map.get(this.key(repo, sha));
    if (!e) return undefined;
    if (e.until < now) { this.map.delete(this.key(repo, sha)); return undefined; }
    return e.info;
  }
  set(repo: string, sha: string, info: CommitInfo | null, now: number) {
    const k = this.key(repo, sha);
    this.map.delete(k);
    this.map.set(k, { info, until: info ? Number.MAX_SAFE_INTEGER : now + MISS_TTL_MS });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string);
  }
}

export interface WantedCommit { repo: string; sha: string; branch: string | null }

/**
 * What to ask GitHub for, per repository: the branches that cover the most missing commits (at most 3 overall),
 * then the commits still missing one by one (at most 8 overall). Commits that aren't full 40-character SHAs are skipped.
 */
export function planLookups(missing: WantedCommit[]): { branches: Array<{ repo: string; branch: string }>; singles: (covered: (repo: string, sha: string) => boolean) => WantedCommit[] } {
  const valid = missing.filter((m) => /^[0-9a-f]{40}$/.test(m.sha) && /^[\w.-]+\/[\w.-]+$/.test(m.repo));
  const byBranch = new Map<string, { repo: string; branch: string; count: number }>();
  for (const m of valid) {
    if (!m.branch) continue;
    const k = `${m.repo}\n${m.branch}`;
    const e = byBranch.get(k) ?? { repo: m.repo, branch: m.branch, count: 0 };
    e.count++; byBranch.set(k, e);
  }
  const branches = [...byBranch.values()].sort((a, b) => b.count - a.count).slice(0, MAX_BRANCH_LISTS).map(({ repo, branch }) => ({ repo, branch }));
  const singles = (covered: (repo: string, sha: string) => boolean) => {
    const seen = new Set<string>();
    return valid.filter((m) => { const k = `${m.repo}@${m.sha}`; if (seen.has(k) || covered(m.repo, m.sha)) return false; seen.add(k); return true; }).slice(0, MAX_SINGLE_LOOKUPS);
  };
  return { branches, singles };
}
