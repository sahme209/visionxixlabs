#!/usr/bin/env node
/**
 * V19 release agent: release one ref through V19's governed deploy path with no pairing click.
 *
 *   node scripts/v19-release-agent/release.mjs --repo owner/repo --ref release/x --pr 540 \
 *     [--envs development,staging,production] [--from <earlier deployment id to promote>] [--ref-kind branch|tag] [--api https://visionxixlabs.com]
 *
 * The credential is a workspace API key with the `deploy:request` scope, created by an owner under
 * Control → API keys ("Release agent" preset; at most 90 days, revocable there at any time). It is read
 * from V19_RELEASE_AGENT_KEY, or on macOS from the login keychain item "v19-release-agent"
 * (security add-generic-password -s v19-release-agent -a "$USER" -w). It is never printed.
 *
 * Every stage goes through POST /api/v1/deployments, so every gate a person meets in the desktop app
 * applies (branch policy, merged PR, tests, signed build-once digest, promotion order, approvals, freeze),
 * the key acts as its owner, and the audit log records the key. Each later stage is a promotion of the
 * stage before it. A refusal or failure stops the release; nothing is retried past a gate.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function parseArgs(argv) {
  const out = { envs: ["development", "staging", "production"], api: "https://visionxixlabs.com" };
  for (let i = 0; i < argv.length; i += 2) {
    const [k, v] = [argv[i], argv[i + 1]];
    if (v === undefined || v.startsWith("--")) throw new Error(`missing value for ${k}`);
    if (k === "--repo") out.repo = v;
    else if (k === "--ref") out.ref = v;
    else if (k === "--pr") out.pr = Number(v);
    else if (k === "--envs") out.envs = v.split(",").map((s) => s.trim()).filter(Boolean);
    else if (k === "--api") out.api = v.replace(/\/+$/, "");
    else if (k === "--from") out.from = v;
    else if (k === "--ref-kind") out.refKind = v;
    else throw new Error(`unknown option ${k}`);
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(out.repo ?? "")) throw new Error("--repo owner/repo is required");
  if (!out.ref) throw new Error("--ref is required");
  out.refKind ??= /^desktop-v|^v\d/.test(out.ref) ? "tag" : "branch";
  if (out.refKind !== "branch" && out.refKind !== "tag") throw new Error("--ref-kind must be branch or tag");
  if (out.pr !== undefined && !(Number.isInteger(out.pr) && out.pr > 0)) throw new Error("--pr must be a pull request number");
  if (out.envs.length === 0 || !out.envs.every((e) => /^[a-z0-9][a-z0-9-]{0,62}$/.test(e))) throw new Error("--envs must be environment slugs");
  if (!/^https:\/\//.test(out.api) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(out.api)) throw new Error("--api must be https");
  return out;
}

/** The request body for one stage: later stages promote the earlier stage's deployment. */
export function stageBody(opts, environment, promotedFromExecutionId) {
  return {
    repository: opts.repo, environment, ref: opts.ref, refKind: opts.refKind ?? "branch",
    ...(opts.pr ? { pullRequestNumber: opts.pr } : {}),
    ...(promotedFromExecutionId ? { promotedFromExecutionId } : {}),
  };
}

/** One idempotency key per (ref, environment, promoted-from), so a rerun never dispatches twice. */
export function idempotencyKey(opts, environment, promotedFromExecutionId) {
  const raw = `release-agent:${opts.repo}:${opts.ref}:${environment}:${promotedFromExecutionId ?? "first"}`;
  return raw.replace(/[^A-Za-z0-9:._/-]/g, "-").slice(0, 200);
}

/** What to do with a finished deployment poll. */
export function judge(data) {
  if (data?.status !== "completed") return "wait";
  return data.conclusion === "success" ? "next" : "stop";
}

export function readKey(env = process.env) {
  if (env.V19_RELEASE_AGENT_KEY) return env.V19_RELEASE_AGENT_KEY.trim();
  if (process.platform === "darwin") {
    try { return execFileSync("security", ["find-generic-password", "-s", "v19-release-agent", "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* not stored */ }
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function release(opts, key, { fetchImpl = fetch, log = console.log, pollMs = 15_000, approvalWaitMs = 30 * 60_000, deployWaitMs = 60 * 60_000 } = {}) {
  // Network blips (DNS, Wi-Fi) are retried; every POST carries an Idempotency-Key, so a retry never dispatches twice.
  const call = async (url, init) => {
    for (let attempt = 1; ; attempt++) {
      try { return await fetchImpl(url, init); } catch (e) {
        if (attempt >= 20) throw e;
        log(`network error (${e.cause?.code ?? e.message}); retrying`);
        await sleep(Math.min(pollMs, 15_000) * Math.min(attempt, 4));
      }
    }
  };
  const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  let previous = opts.from ?? null;
  const done = [];
  for (const environment of opts.envs) {
    const body = JSON.stringify(stageBody(opts, environment, previous));
    const idem = idempotencyKey(opts, environment, previous);
    let started = null;
    const approvalDeadline = Date.now() + approvalWaitMs;
    for (;;) {
      const res = await call(`${opts.api}/api/v1/deployments`, { method: "POST", headers: { ...headers, "Idempotency-Key": idem }, body });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.data?.execution?.id) { started = json.data.execution; break; }
      if (res.ok) throw Object.assign(new Error(`${environment}: V19 dispatched without a tracked deployment, so the next stage can't promote it`), { stage: environment, done });
      if (res.status === 409 && json.error === "deploy_approval_required" && Date.now() < approvalDeadline) {
        log(`${environment}: waiting for approval ${json.approvalRequestId ?? "(request not recorded)"} in V19`);
        await sleep(pollMs * 2);
        continue;
      }
      throw Object.assign(new Error(`${environment}: V19 refused the deploy (${res.status} ${json.error ?? "unknown"})`), { stage: environment, response: json, done });
    }
    const id = started.id;
    log(`${environment}: dispatched ${id}${started.workflowUrl ? ` ${started.workflowUrl}` : ""}`);
    const deadline = Date.now() + deployWaitMs;
    for (;;) {
      await sleep(pollMs);
      const res = await call(`${opts.api}/api/v1/deployments/${encodeURIComponent(id)}`, { headers });
      const json = await res.json().catch(() => ({}));
      const verdict = res.ok ? judge(json.data) : "wait";
      if (verdict === "next") { log(`${environment}: succeeded (${json.data.sourceCommitSha?.slice(0, 12) ?? "?"})`); break; }
      if (verdict === "stop") throw Object.assign(new Error(`${environment}: deployment ${id} ended ${json.data.conclusion}${json.data.rollbackStatus ? `, rollback ${json.data.rollbackStatus}` : ""}`), { stage: environment, done });
      if (Date.now() > deadline) throw Object.assign(new Error(`${environment}: deployment ${id} did not finish in time`), { stage: environment, done });
    }
    done.push({ environment, id });
    previous = id;
  }
  return done;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (e) { console.error(String(e.message)); process.exit(2); }
  const key = readKey();
  if (!key) { console.error("No release agent key. Create one under Control → API keys (Release agent), then set V19_RELEASE_AGENT_KEY or store it in the keychain item v19-release-agent."); process.exit(2); }
  release(opts, key).then((done) => { console.log(`Released ${opts.ref} to ${done.map((d) => d.environment).join(" → ")}`); }, (e) => { console.error(e.message); process.exit(1); });
}
