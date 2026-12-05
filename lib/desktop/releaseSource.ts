/**
 * Where published desktop releases live (pure).
 *
 * Releases are read from GitHub Releases by default. Set `V19_DESKTOP_RELEASE_HOST` to the base URL
 * of a Forgejo/Gitea server (V19 Code, e.g. `https://code.visionxixlabs.com`) to read the same
 * releases, rollout file and update signatures from there instead. Owner and repository keep the
 * existing `AXIOM_DESKTOP_REPO_OWNER` / `AXIOM_DESKTOP_REPO_NAME` settings.
 *
 * A malformed host is refused, never guessed: callers report the release lookup as unavailable.
 */

export type ReleaseHostKind = "github" | "forgejo";

export interface ReleaseSource {
  kind: ReleaseHostKind;
  owner: string;
  repo: string;
  /** API root without a trailing slash. */
  apiBase: string;
  /** Web root without a trailing slash (release pages and asset downloads). */
  webBase: string;
}

const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;

export class ReleaseSourceConfigError extends Error {
  constructor(message: string) { super(message); this.name = "ReleaseSourceConfigError"; }
}

export function resolveReleaseSource(env: Record<string, string | undefined> = process.env): ReleaseSource {
  const owner = env.AXIOM_DESKTOP_REPO_OWNER?.trim() || "sahme209";
  const repo = env.AXIOM_DESKTOP_REPO_NAME?.trim() || "axiom-releases";
  if (!NAME_RE.test(owner) || !NAME_RE.test(repo) || owner.startsWith(".") || repo.startsWith(".")) {
    throw new ReleaseSourceConfigError("release_repo_name_invalid");
  }
  const host = env.V19_DESKTOP_RELEASE_HOST?.trim();
  if (!host || host.toLowerCase() === "github") {
    return { kind: "github", owner, repo, apiBase: "https://api.github.com", webBase: "https://github.com" };
  }
  let url: URL;
  try { url = new URL(host); } catch { throw new ReleaseSourceConfigError("release_host_invalid"); }
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) throw new ReleaseSourceConfigError("release_host_not_https");
  if (url.username || url.password || url.search || url.hash) throw new ReleaseSourceConfigError("release_host_invalid");
  if (url.hostname === "github.com" || url.hostname === "api.github.com") {
    return { kind: "github", owner, repo, apiBase: "https://api.github.com", webBase: "https://github.com" };
  }
  const webBase = `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  return { kind: "forgejo", owner, repo, apiBase: `${webBase}/api/v1`, webBase };
}

const path = (s: ReleaseSource) => `${encodeURIComponent(s.owner)}/${encodeURIComponent(s.repo)}`;

/**
 * List of releases, newest first, bounded to 30. `pageQuery: false` keeps the bare GitHub URL the
 * download manifest has always used (GitHub's default page is also 30).
 */
export function releasesListUrl(s: ReleaseSource, pageQuery = true): string {
  if (s.kind === "github") return `${s.apiBase}/repos/${path(s)}/releases${pageQuery ? "?per_page=30" : ""}`;
  return `${s.apiBase}/repos/${path(s)}/releases?limit=30`;
}

/** Raw contents of a file on the repository's default branch. */
export function rawFileUrl(s: ReleaseSource, filePath: string): string {
  const encoded = filePath.split("/").map(encodeURIComponent).join("/");
  return s.kind === "github"
    ? `${s.apiBase}/repos/${path(s)}/contents/${encoded}`
    : `${s.apiBase}/repos/${path(s)}/raw/${encoded}`;
}

/** Public page of one release. */
export function releasePageUrl(s: ReleaseSource, tag: string): string {
  return `${s.webBase}/${path(s)}/releases/tag/${encodeURIComponent(tag)}`;
}

/** Every published asset URL starts with this; anything else is refused. */
export function assetDownloadPrefix(s: ReleaseSource): string {
  return `${s.webBase}/${path(s)}/releases/download/`;
}

/** Request headers for the host's API. `raw` asks for file contents instead of JSON metadata. */
export function releaseApiHeaders(s: ReleaseSource, userAgent: string, token?: string, raw = false): Record<string, string> {
  const headers: Record<string, string> = { "User-Agent": userAgent };
  if (s.kind === "github") {
    headers.Accept = raw ? "application/vnd.github.raw+json" : "application/vnd.github+json";
    if (token) headers.Authorization = `Bearer ${token}`;
  } else {
    headers.Accept = raw ? "*/*" : "application/json";
    if (token) headers.Authorization = `token ${token}`;
  }
  return headers;
}

/** Short host name for messages shown to people. */
export function releaseHostLabel(s: ReleaseSource): string {
  return s.kind === "github" ? "GitHub" : "V19 Code";
}
