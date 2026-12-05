/**
 * Server side of the repository directory's live GitHub read: mints a token
 * scoped to one repository through the workspace's own GitHub App
 * installation, reads its signals, and remembers the answer for a minute so a
 * refresh storm doesn't spend the installation's rate limit.
 *
 * Also saves what it read about branch protection, CODEOWNERS and the PR
 * template onto the Repository row (best-effort), so other surfaces that read
 * those columns (service catalog, recorded fallback) stop seeing "none".
 */

import "server-only";

import { prisma } from "@/lib/db";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { allUnavailable, readGithubRepositorySignals, signalIssue, type GithubGet, type RepositorySignals } from "./githubRepositorySignals";
import type { RepositoryRow } from "./repositoryListResponder";

const TTL_MS = 60_000;
const GITHUB_TIMEOUT_MS = 8_000;
const cache = new Map<string, { at: number; signals: RepositorySignals }>();

function githubGet(token: string): GithubGet {
  return async (path) => {
    try {
      const res = await fetch(`https://api.github.com${path}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "v19-repository-directory/1.0" },
        cache: "no-store",
        signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
      });
      if (!res.ok) return { ok: false, status: res.status };
      return { ok: true, body: await res.json() as unknown };
    } catch {
      return { ok: false, status: 0 };
    }
  };
}

export async function readLiveRepositorySignals(organizationId: string, row: RepositoryRow, now = Date.now()): Promise<RepositorySignals | null> {
  if (row.provider !== "github") return null;
  const key = `${organizationId}|${row.id}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.signals;

  const parsed = parseRepositoryFullName(`${row.remoteOwner}/${row.remoteName}`);
  let signals: RepositorySignals;
  if (!parsed) {
    signals = allUnavailable(signalIssue("repository_not_found"));
  } else {
    const token = await resolveTenantScopedToken(organizationId, parsed).catch(() => ({ ok: false as const, error: "github_token_unavailable" as const }));
    signals = token.ok
      ? await readGithubRepositorySignals({ get: githubGet(token.token), owner: parsed.owner, repo: parsed.repo, defaultBranch: row.defaultBranch })
      : allUnavailable(signalIssue(token.error === "github_not_connected" ? "github_not_connected" : "repository_not_in_installation"));
  }

  if (cache.size > 2_000) cache.clear();
  cache.set(key, { at: now, signals });

  if (signals.protection.status === "live") {
    const p = signals.protection.value;
    try {
      await prisma.repository.updateMany({
        where: { id: row.id, organizationId },
        data: {
          protectedBranches: [...row.protectedBranches.filter((b) => b !== row.defaultBranch), ...(p.defaultBranchProtected ? [row.defaultBranch] : [])],
          codeownersPresent: p.codeownersPresent,
          prTemplatePresent: p.prTemplatePresent,
        },
      });
    } catch { /* best-effort */ }
  }
  return signals;
}
