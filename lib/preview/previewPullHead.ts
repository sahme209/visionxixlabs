import "server-only";
/**
 * The commit a pull request is at right now, asked from GitHub with the workspace's own connection.
 * A preview visit made for a pull request records this as "the commit under review", so the build match
 * on the visit is V19's own comparison and never the desktop's claim.
 */
import { resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { createGithubMergeCheckClient } from "@/lib/connectors/github/githubMergeCheckClient";

export type PullHead = { state: "found"; headSha: string } | { state: "not_found" } | { state: "unknown" };

export async function readPullHead(organizationId: string, repository: string, number: number): Promise<PullHead> {
  const [owner, name] = repository.split("/");
  if (!owner || !name) return { state: "unknown" };
  try {
    const token = await resolveTenantScopedToken(organizationId, { owner, repo: name });
    if (!token?.ok) return { state: "unknown" };
    const pull = await createGithubMergeCheckClient(token.token, { owner, name }).getPullRequest(number);
    return pull ? { state: "found", headSha: pull.headSha.toLowerCase() } : { state: "not_found" };
  } catch {
    return { state: "unknown" };
  }
}
