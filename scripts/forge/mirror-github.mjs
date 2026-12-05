#!/usr/bin/env node
/**
 * Sets up Forgejo pull mirrors ("standby copies") of GitHub repositories.
 *
 * GitHub stays the main copy. Forgejo only pulls from it on a timer; nothing
 * here writes to GitHub. Dry run by default; pass --apply to create mirrors.
 *
 *   FORGE_URL=https://code.example.com FORGE_TOKEN=... \
 *   GITHUB_READ_TOKEN=... (only for private repos; read-only, contents:read) \
 *   node scripts/forge/mirror-github.mjs sahme209/visionxixlabs sahme209/v19-deploy-sandbox [--apply]
 *
 * Options: --owner <forgejo user or org> (default "v19"), --interval 10m0s.
 * Exits 0 when every repository is mirrored (or would be, in a dry run),
 * 1 on any refusal or error. Tokens are never printed.
 */

const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;
const INTERVAL = /^(\d+h)?(\d+m)?(\d+s)?$/;

/** Normalizes and checks the Forgejo origin: https, no path, no credentials. */
export function forgeOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error("FORGE_URL is not a valid URL"); }
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("FORGE_URL must be an https:// address without credentials");
  if (url.pathname !== "/" && url.pathname !== "") throw new Error("FORGE_URL must be the server address only, with no path");
  return url.origin;
}

export function parseArgs(argv) {
  const out = { repos: [], apply: false, owner: "v19", interval: "10m0s" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") out.apply = true;
    else if (arg === "--owner") out.owner = argv[++i] ?? "";
    else if (arg === "--interval") out.interval = argv[++i] ?? "";
    else if (arg.startsWith("--")) throw new Error(`Unknown option ${arg}`);
    else out.repos.push(arg);
  }
  if (out.repos.length === 0) throw new Error("Name at least one GitHub repository as owner/name");
  for (const repo of out.repos) if (!REPO.test(repo)) throw new Error(`Not a GitHub owner/name: ${repo}`);
  if (!NAME.test(out.owner)) throw new Error("--owner must be a Forgejo user or organization name");
  if (!out.interval || !INTERVAL.test(out.interval)) throw new Error("--interval must look like 10m0s or 1h0m0s");
  return out;
}

async function api(fetchImpl, origin, token, path, init = {}) {
  const response = await fetchImpl(new URL(path, origin), {
    ...init,
    headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `token ${token}` },
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  let body = null;
  try { body = await response.json(); } catch { body = null; }
  return { status: response.status, body };
}

/**
 * For each repository: "exists" (already a mirror), "planned" (dry run),
 * "created", or "refused" with a reason. Never throws for one repository's
 * failure; the caller decides the exit code.
 */
export async function mirrorRepositories({ origin, token, githubToken, repos, owner, interval, apply, private: isPrivate = true, fetchImpl = globalThis.fetch }) {
  const results = [];
  for (const repo of repos) {
    const name = repo.split("/")[1];
    const existing = await api(fetchImpl, origin, token, `/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`);
    if (existing.status === 200) {
      if (existing.body?.mirror === true && existing.body?.empty === true) results.push({ repo, outcome: "refused", reason: `${owner}/${name} is a mirror with no content (its first sync failed); delete it and run again` });
      else if (existing.body?.mirror === true) results.push({ repo, outcome: "exists", target: `${owner}/${name}` });
      else results.push({ repo, outcome: "refused", reason: `${owner}/${name} already exists and is not a mirror; not touching it` });
      continue;
    }
    if (existing.status !== 404) {
      results.push({ repo, outcome: "refused", reason: `Forgejo answered ${existing.status} when checking ${owner}/${name}` });
      continue;
    }
    if (!apply) { results.push({ repo, outcome: "planned", target: `${owner}/${name}` }); continue; }
    const created = await api(fetchImpl, origin, token, "/api/v1/repos/migrate", {
      method: "POST",
      body: JSON.stringify({
        clone_addr: `https://github.com/${repo}.git`,
        service: "github",
        repo_owner: owner,
        repo_name: name,
        mirror: true,
        mirror_interval: interval,
        private: isPrivate,
        wiki: false,
        issues: false,
        pull_requests: false,
        releases: false,
        ...(githubToken ? { auth_token: githubToken } : {}),
      }),
    });
    if (created.status === 201) results.push({ repo, outcome: "created", target: `${owner}/${name}` });
    else results.push({ repo, outcome: "refused", reason: `Forgejo refused the mirror (${created.status})` });
  }
  return results;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const origin = forgeOrigin(process.env.FORGE_URL ?? "");
  const token = process.env.FORGE_TOKEN ?? "";
  if (!token) throw new Error("Set FORGE_TOKEN to a Forgejo token with write:repository");
  const results = await mirrorRepositories({ origin, token, githubToken: process.env.GITHUB_READ_TOKEN || null, ...args });
  for (const r of results) console.log(`${r.outcome.padEnd(8)} ${r.repo}${r.target ? ` -> ${origin}/${r.target}` : ""}${r.reason ? ` (${r.reason})` : ""}`);
  if (!args.apply) console.log("Dry run. Pass --apply to create the planned mirrors.");
  process.exitCode = results.some((r) => r.outcome === "refused") ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : "mirror setup failed"); process.exitCode = 1; });
}
