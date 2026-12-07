#!/usr/bin/env node
// The website server's settings, read from V19 itself instead of Vercel ("V19 ships V19").
//
//   node scripts/v19-server-release/settings-from-v19.mjs <environment-slug> <v19-execution-id> <out-file>
//
// Plain settings come from the environment's configuration variables
// (GET /api/v1/environments/{slug}/variables, workspace defaults overridden by the environment).
// A variable whose value is `secret://v19/<name>` is filled from V19 Secrets for this deployment
// (GET /api/v1/deployments/{id}/secrets; V19 records which secret version the release received).
// Writes KEY="value" lines (the format `vercel env pull` writes) and prints names and counts only,
// never values. Every value is masked in the GitHub log first.
//
// Environment: V19_SETTINGS_KEY (API key with pipeline:read and secrets:read), V19_API_URL
// (default https://visionxixlabs.com).
// Exit 0 written; 1 refused or incomplete (never deploy half the settings); 2 V19 could not be
// reached, so the caller may keep the settings already on the server.

import { writeFileSync } from "node:fs";

export const UNREACHABLE = 2;
export const REFUSED = 1;
const SECRET_REF = /^secret:\/\/v19\/([a-z0-9][a-z0-9._-]{0,62})$/;
const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
// These describe the host, not the app; the release workflow sets this server's own values.
const HOST_KEYS = /^(VERCEL|VERCEL_[A-Z0-9_]*|NEXTAUTH_URL|NODE_ENV|V19_CRON_ENABLED)$/;

export class SettingsError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

/** One env-file line in the quoted form `vercel env pull` writes (compose reads \n, \" and \\). */
export function envLine(key, value) {
  return `${key}="${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, "\\n")}"`;
}

async function getJson(fetchImpl, url, key) {
  let res;
  try {
    res = await fetchImpl(url, { headers: { authorization: `Bearer ${key}`, accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new SettingsError(`V19 could not be reached (${new URL(url).pathname}).`, UNREACHABLE);
  }
  let body = null;
  try { body = await res.json(); } catch { /* reported below */ }
  if (res.status >= 500 || res.status === 429) throw new SettingsError(`V19 answered ${res.status} for ${new URL(url).pathname}.`, UNREACHABLE);
  if (!res.ok || !body?.ok) throw new SettingsError(`V19 refused ${new URL(url).pathname}: ${body?.error ?? res.status}${body?.requiredScope ? ` (the key needs ${body.requiredScope})` : ""}.`, REFUSED);
  return body;
}

/**
 * Resolve the settings for one environment and deployment.
 * Returns { settings: Map<key, value>, plain: number, secrets: number, digest }.
 */
export async function resolveSettings({ api, key, environment, execution, fetchImpl = fetch, mask = () => {} }) {
  if (!key) throw new SettingsError("V19_SETTINGS_KEY is not set (an API key with pipeline:read and secrets:read).", REFUSED);
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(environment ?? "")) throw new SettingsError("Environment slug is missing or invalid.", REFUSED);
  const base = (api || "https://visionxixlabs.com").replace(/\/+$/, "");

  const vars = await getJson(fetchImpl, `${base}/api/v1/environments/${environment}/variables`, key);
  if (vars.withheld?.length) throw new SettingsError(`V19 withheld ${vars.withheld.join(", ")} because they look like credentials. Store them in V19 Secrets and point the variable at secret://v19/<name>.`, REFUSED);
  if (vars.conflicts?.length) throw new SettingsError(`Variable sets disagree on ${vars.conflicts.map((c) => c.key ?? c).join(", ")}. Resolve it in V19 first.`, REFUSED);

  const settings = new Map();
  const wanted = new Map(); // env key -> secret name
  for (const [k, raw] of Object.entries(vars.variables ?? {})) {
    if (!KEY.test(k) || HOST_KEYS.test(k)) continue;
    const ref = SECRET_REF.exec(String(raw).trim());
    if (ref) wanted.set(k, ref[1]);
    else settings.set(k, String(raw));
  }
  const plain = settings.size;

  if (wanted.size) {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(execution ?? "")) throw new SettingsError("Settings point at V19 Secrets, but this run has no V19 deployment record (v19_execution). Start it from V19.", REFUSED);
    const res = await getJson(fetchImpl, `${base}/api/v1/deployments/${execution}/secrets`, key);
    const values = res.data?.secrets ?? {};
    const missing = [...new Set([...wanted.values()].filter((n) => typeof values[n] !== "string"))];
    if (missing.length) throw new SettingsError(`V19 Secrets has no value for ${missing.join(", ")}. Add them in cockpit Secrets before releasing.`, REFUSED);
    for (const [k, name] of wanted) { mask(values[name]); settings.set(k, values[name]); }
  }
  if (!settings.size) throw new SettingsError(`Environment ${environment} has no settings in V19. Refusing to deploy an empty configuration.`, REFUSED);
  return { settings, plain, secrets: wanted.size, digest: vars.digest ?? null };
}

async function main(argv) {
  const [environment, execution, out] = argv;
  if (!out) { console.error("usage: settings-from-v19.mjs <environment> <v19-execution> <out-file>"); return REFUSED; }
  try {
    const mask = (v) => { if (v && v.length >= 4) for (const line of v.split(/\r?\n/)) if (line) process.stdout.write(`::add-mask::${line}\n`); };
    const r = await resolveSettings({ api: process.env.V19_API_URL, key: process.env.V19_SETTINGS_KEY, environment, execution, mask });
    writeFileSync(out, [...r.settings].map(([k, v]) => envLine(k, v)).join("\n") + "\n", { mode: 0o600 });
    console.log(`V19 settings for ${environment}: ${r.plain} plain, ${r.secrets} from V19 Secrets${r.digest ? `, configuration ${r.digest}` : ""}.`);
    return 0;
  } catch (e) {
    if (e instanceof SettingsError) { console.error(e.message); return e.code; }
    console.error("Settings could not be read from V19.");
    return REFUSED;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main(process.argv.slice(2)));
