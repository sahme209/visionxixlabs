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
