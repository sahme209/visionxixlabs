/** Cockpit URLs for V19 Code. Pure, shared by server and client code. */

export function codeRepoPath(owner: string, name: string): string {
  return `/control/code/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

export function codeTreePath(owner: string, name: string, ref: string, path = ""): string {
  const query = new URLSearchParams({ ref });
  if (path) query.set("path", path);
  return `${codeRepoPath(owner, name)}?${query.toString()}`;
}

export function codeBlobPath(owner: string, name: string, ref: string, path: string): string {
  return `${codeRepoPath(owner, name)}/blob?${new URLSearchParams({ ref, path }).toString()}`;
}

export function codePullsPath(owner: string, name: string, state: "open" | "closed" | "all" = "open"): string {
  return `${codeRepoPath(owner, name)}/pulls${state === "open" ? "" : `?state=${state}`}`;
}

export function codePullPath(owner: string, name: string, number: number, tab?: "files" | "commits"): string {
  return `${codeRepoPath(owner, name)}/pulls/${number}${tab ? `?tab=${tab}` : ""}`;
}

export function hostingDeployPath(owner: string, name: string, ref: string): string {
  return `/control/hosting/new?${new URLSearchParams({ repo: `${owner}/${name}`, ref }).toString()}`;
}

export function codeComparePath(owner: string, name: string, base?: string, head?: string): string {
  const query = new URLSearchParams();
  if (base) query.set("base", base);
  if (head) query.set("head", head);
  const text = query.toString();
  return `${codeRepoPath(owner, name)}/compare${text ? `?${text}` : ""}`;
}

export function codeIssuesPath(owner: string, name: string, state: "open" | "closed" = "open"): string {
  return `${codeRepoPath(owner, name)}/issues${state === "open" ? "" : "?state=closed"}`;
}

export function codeIssuePath(owner: string, name: string, number: number): string {
  return `${codeRepoPath(owner, name)}/issues/${number}`;
}

export function codeNewIssuePath(owner: string, name: string): string {
  return `${codeRepoPath(owner, name)}/issues/new`;
}

export function codeEditPath(owner: string, name: string, ref: string, path: string): string {
  return `${codeRepoPath(owner, name)}/edit?${new URLSearchParams({ ref, path }).toString()}`;
}

/** Delete a file on `ref` (asks to confirm first). */
export function codeDeletePath(owner: string, name: string, ref: string, path: string): string {
  return `${codeRepoPath(owner, name)}/edit?${new URLSearchParams({ ref, path, delete: "1" }).toString()}`;
}

/** Add a new file in `dir` on `ref`. */
export function codeNewFilePath(owner: string, name: string, ref: string, dir = ""): string {
  const query = new URLSearchParams({ ref, new: "1" });
  if (dir) query.set("dir", dir);
  return `${codeRepoPath(owner, name)}/edit?${query.toString()}`;
}

export function codeBlamePath(owner: string, name: string, ref: string, path: string): string {
  return `${codeRepoPath(owner, name)}/blame?${new URLSearchParams({ ref, path }).toString()}`;
}

/** The issue board, optionally for one milestone. */
export function codeBoardPath(owner: string, name: string, milestone?: string): string {
  return `${codeRepoPath(owner, name)}/board${milestone ? `?${new URLSearchParams({ milestone }).toString()}` : ""}`;
}

export function codeFindPath(owner: string, name: string, ref?: string): string {
  return `${codeRepoPath(owner, name)}/find${ref ? `?${new URLSearchParams({ ref }).toString()}` : ""}`;
}

export function codeInsightsPath(owner: string, name: string): string {
  return `${codeRepoPath(owner, name)}/insights`;
}

export function codeChangeRecordPath(owner: string, name: string, number: number, format: "md" | "json" | "signed" = "md"): string {
  return `/api/dashboard/forgejo-code/evidence?${new URLSearchParams({ repository: `${owner}/${name}`, number: String(number), format }).toString()}`;
}

export function codeActionsPath(owner: string, name: string, filter: { workflow?: string; branch?: string; status?: string; page?: number } = {}): string {
  const query = new URLSearchParams();
  if (filter.workflow) query.set("workflow", filter.workflow);
  if (filter.branch) query.set("branch", filter.branch);
  if (filter.status) query.set("status", filter.status);
  if (filter.page && filter.page > 1) query.set("page", String(filter.page));
  const text = query.toString();
  return `${codeRepoPath(owner, name)}/actions${text ? `?${text}` : ""}`;
}

export function codeRunPath(owner: string, name: string, run: number, job?: number): string {
  return `${codeRepoPath(owner, name)}/actions/runs/${run}${job ? `?job=${job}` : ""}`;
}

export function codeJobLogPath(owner: string, name: string, job: number): string {
  return `/api/dashboard/forgejo-code/actions?${new URLSearchParams({ repository: `${owner}/${name}`, job: String(job) }).toString()}`;
}

/**
 * A check's link on the server (…/{owner}/{repo}/actions/runs/{n}[/jobs/{i}]) as the
 * V19 run page, so checks open inside V19. Null for anything else.
 */
export function v19RunPathForTarget(targetUrl: string | null, serverOrigin: string, owner: string, name: string): string | null {
  if (!targetUrl) return null;
  try {
    const url = new URL(targetUrl);
    if (url.origin !== serverOrigin) return null;
    const match = /^\/([^/]+)\/([^/]+)\/actions\/runs\/(\d+)(?:\/jobs\/\d+)?\/?$/.exec(url.pathname);
    if (!match || match[1].toLowerCase() !== owner.toLowerCase() || match[2].toLowerCase() !== name.toLowerCase()) return null;
    // The server's link carries the run's number, not its id; the run page resolves it.
    return `${codeRepoPath(owner, name)}/actions/runs/${Number(match[3])}?by=number`;
  } catch {
    return null;
  }
}

export type CodeSearchKind = "code" | "pulls" | "issues";

/** Search across every V19 Code repository in the workspace. */
export function codeSearchPath(q = "", type: CodeSearchKind = "code", state?: "open" | "closed" | "all"): string {
  const query = new URLSearchParams();
  if (q) query.set("q", q);
  if (type !== "code") query.set("type", type);
  if (state && state !== "open") query.set("state", state);
  const text = query.toString();
  return `/control/code/search${text ? `?${text}` : ""}`;
}

/** Commit history of a branch, optionally of one file or folder. */
export function codeCommitsPath(owner: string, name: string, ref: string, path = "", page = 1): string {
  const query = new URLSearchParams({ ref });
  if (path) query.set("path", path);
  if (page > 1) query.set("page", String(page));
  return `${codeRepoPath(owner, name)}/commits?${query.toString()}`;
}

export function codeCommitPath(owner: string, name: string, sha: string): string {
  return `${codeRepoPath(owner, name)}/commit/${encodeURIComponent(sha)}`;
}

export function codeBranchesPath(owner: string, name: string): string {
  return `${codeRepoPath(owner, name)}/branches`;
}

export function codeReleasesPath(owner: string, name: string, tab?: "tags"): string {
  return `${codeRepoPath(owner, name)}/releases${tab ? `?tab=${tab}` : ""}`;
}

export function codeNewReleasePath(owner: string, name: string): string {
  return `${codeRepoPath(owner, name)}/releases/new`;
}
