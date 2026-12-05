#!/usr/bin/env node
/**
 * Mirrors every GitHub Action our workflows use into V19 Code, so builds keep working when
 * github.com is down or an action is deleted upstream.
 *
 * Forgejo resolves `uses: owner/repo@ref` against its own server when the server is configured with
 * `[actions] DEFAULT_ACTIONS_URL = self` (deploy/forge/docker-compose.yml sets it from phase 3).
 * So each action is mirrored under the SAME owner and name (actions/checkout -> <forge>/actions/checkout),
 * and workflows need no edits. Mirrors are public on the forge (they are public on GitHub) and pull
 * from GitHub every 8 hours.
 *
 * Dry run by default; --apply creates the organizations and mirrors. Nothing is written to GitHub.
 *
 *   FORGE_URL=https://code.example.com FORGE_TOKEN=... node scripts/forge/mirror-actions.mjs [--apply]
 *
 * Exits 1 if any action could not be mirrored. Tokens are never printed.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { forgeOrigin, mirrorRepositories } from "./mirror-github.mjs";

const OWNER = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;

/**
 * External actions used by the workflow files: "owner/repo" for every `uses: owner/repo[/path]@ref`.
 * Local actions (./...), docker:// images and commented-out lines are skipped.
 */
export function actionsUsed(workflowTexts) {
  const found = new Set();
  for (const text of workflowTexts) {
    for (const line of text.split("\n")) {
      const match = line.match(/^\s*(?:-\s+)?uses:\s*["']?([^"'\s#]+)/);
      if (!match) continue;
      const ref = match[1];
      if (ref.startsWith("./") || ref.startsWith("docker://")) continue;
      const [path] = ref.split("@");
      const [owner, repo] = path.split("/");
      if (!owner || !repo || !OWNER.test(owner) || !OWNER.test(repo)) continue;
      found.add(`${owner}/${repo}`);
    }
  }
  return [...found].sort();
}

export function readWorkflows(root) {
  const dir = join(root, ".github", "workflows");
  return readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).map((f) => readFileSync(join(dir, f), "utf8"));
}

async function ensureOrg(fetchImpl, origin, token, org, apply) {
  const headers = { Accept: "application/json", "Content-Type": "application/json", Authorization: `token ${token}` };
  const got = await fetchImpl(new URL(`/api/v1/orgs/${encodeURIComponent(org)}`, origin), { headers, redirect: "error", signal: AbortSignal.timeout(60_000) });
  if (got.status === 200) return "exists";
  if (got.status !== 404) return `refused (${got.status})`;
  if (!apply) return "planned";
  const made = await fetchImpl(new URL("/api/v1/orgs", origin), {
    method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(60_000),
    body: JSON.stringify({ username: org, visibility: "public", description: `Mirror of github.com/${org} actions used by V19's workflows` }),
  });
  return made.status === 201 ? "created" : `refused (${made.status})`;
}

/** Plans or creates one public pull mirror per action, under the action's own owner name. */
export async function mirrorActions({ origin, token, actions, apply, interval = "8h0m0s", fetchImpl = globalThis.fetch }) {
  const results = [];
  for (const owner of [...new Set(actions.map((a) => a.split("/")[0]))]) {
    const org = await ensureOrg(fetchImpl, origin, token, owner, apply);
    const mine = actions.filter((a) => a.startsWith(`${owner}/`));
    if (org.startsWith("refused")) {
      for (const repo of mine) results.push({ repo, outcome: "refused", reason: `organization ${owner}: ${org}` });
      continue;
    }
    if (org === "planned") { // the organization doesn't exist yet, so neither do its mirrors
      for (const repo of mine) results.push({ repo, outcome: "planned", target: repo });
      continue;
    }
    results.push(...await mirrorRepositories({ origin, token, githubToken: null, repos: mine, owner, interval, apply, private: false, fetchImpl }));
  }
  return results;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const origin = forgeOrigin(process.env.FORGE_URL ?? "");
  const token = process.env.FORGE_TOKEN ?? "";
  if (!token) throw new Error("Set FORGE_TOKEN to a Forgejo admin token (it creates organizations)");
  const actions = actionsUsed(readWorkflows(process.cwd()));
  const results = await mirrorActions({ origin, token, actions, apply });
  for (const r of results) console.log(`${r.outcome.padEnd(8)} ${r.repo}${r.target ? ` -> ${origin}/${r.target}` : ""}${r.reason ? ` (${r.reason})` : ""}`);
  if (!apply) console.log(`Dry run: ${actions.length} actions. Pass --apply to create the planned mirrors.`);
  process.exitCode = results.some((r) => r.outcome === "refused") ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : "action mirror setup failed"); process.exitCode = 1; });
}
