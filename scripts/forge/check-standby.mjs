#!/usr/bin/env node
/**
 * Checks that V19's standby copies on our Forgejo server are fresh.
 *
 *   FORGE_URL=https://code.example.com FORGE_TOKEN=... \
 *   node scripts/forge/check-standby.mjs --require v19/visionxixlabs [--max-minutes 60]
 *
 * Uses the same rules as the cockpit (lib/integrations/forgejo/standbyCopy.ts).
 * Exits 1 when a required copy is missing or any copy is not fresh within
 * --max-minutes (default 60, the phase-1 gate in docs/product/v19-code.md).
 * Read-only. When FORGE_URL is unset it says so and exits 0, so a scheduled
 * job can exist before the server does.
 */

import { assessStandbyCopy, describeStandbyCopy } from "../../lib/integrations/forgejo/standbyCopy.ts";
import { forgeOrigin } from "./mirror-github.mjs";

export function parseCheckArgs(argv) {
  const out = { require: [], maxMinutes: 60 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--require") out.require.push(argv[++i] ?? "");
    else if (arg === "--max-minutes") out.maxMinutes = Number(argv[++i]);
    else throw new Error(`Unknown argument ${arg}`);
  }
  if (!Number.isInteger(out.maxMinutes) || out.maxMinutes < 1) throw new Error("--max-minutes must be a whole number of minutes");
  for (const name of out.require) if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(name)) throw new Error(`Not a Forgejo owner/name: ${name}`);
  return out;
}

/** Pure: turns the server's mirror list into a report and a pass/fail. */
export function evaluateStandbyCopies({ mirrors, require, maxMinutes, now }) {
  const rows = mirrors.map((m) => {
    const assessment = assessStandbyCopy({ mirrorUpdatedAt: m.mirror_updated, mirrorInterval: m.mirror_interval, now, maxFreshMinutes: maxMinutes });
    return { name: m.full_name, state: assessment.state, summary: describeStandbyCopy(assessment) };
  });
  const missing = require.filter((name) => !rows.some((row) => row.name.toLowerCase() === name.toLowerCase()));
  const unhealthy = rows.filter((row) => row.state !== "fresh");
  return { rows, missing, ok: missing.length === 0 && unhealthy.length === 0 && rows.length > 0 };
}

async function main() {
  const args = parseCheckArgs(process.argv.slice(2));
  if (!process.env.FORGE_URL) { console.log("FORGE_URL is not set; no standby server to check yet."); return; }
  const origin = forgeOrigin(process.env.FORGE_URL);
  const token = process.env.FORGE_TOKEN ?? "";
  if (!token) throw new Error("Set FORGE_TOKEN to a Forgejo token that can read repositories");
  const url = new URL("/api/v1/repos/search?mode=mirror&limit=50", origin);
  const response = await fetch(url, { headers: { Accept: "application/json", Authorization: `token ${token}` }, redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (response.status !== 200) throw new Error(`Forgejo answered ${response.status}`);
  const body = await response.json();
  const mirrors = Array.isArray(body?.data) ? body.data.filter((m) => m?.mirror === true) : [];
  const report = evaluateStandbyCopies({ mirrors, require: args.require, maxMinutes: args.maxMinutes, now: new Date() });
  for (const row of report.rows) console.log(`${row.state.padEnd(12)} ${row.name} · ${row.summary}`);
  for (const name of report.missing) console.log(`missing      ${name} · no pull mirror with this name`);
  if (report.rows.length === 0) console.log("No pull mirrors on this server.");
  process.exitCode = report.ok ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : "standby check failed"); process.exitCode = 1; });
}
