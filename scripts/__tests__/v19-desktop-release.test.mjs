// V19-started desktop release: the wrapper workflow's checks and the V19 approval gate script.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { parse } from "yaml";

const root = new URL("../../", import.meta.url);
const wrapper = parse(readFileSync(new URL(".github/workflows/v19-desktop-release.yml", root), "utf8"));
const release = parse(readFileSync(new URL(".github/workflows/desktop-release.yml", root), "utf8"));
const GATE = new URL("scripts/v19-desktop-release/gate.sh", root).pathname;
const SHA = "a".repeat(40);

test("V19 starts it with exactly the four inputs it sends every workflow target", () => {
  assert.deepEqual(Object.keys(wrapper.on), ["workflow_dispatch"]);
  assert.deepEqual(Object.keys(wrapper.on.workflow_dispatch.inputs), ["environment", "commit", "digest", "v19_execution"]);
});

test("the release is the unchanged desktop release workflow, gated by V19, with no deadlocking concurrency", () => {
  assert.equal(wrapper.concurrency, undefined);
  const job = wrapper.jobs.release;
  assert.equal(job.uses, "./.github/workflows/desktop-release.yml");
  assert.equal(job.with.v19_gate, true);
  assert.equal(job.secrets, "inherit");
  assert.deepEqual(job.needs, "preflight");
  // The caller must grant what the called jobs need (verify-candidate attests provenance).
  assert.equal(job.permissions["id-token"], "write");
  assert.equal(job.permissions.attestations, "write");
  assert.equal(release.concurrency.group, "desktop-native-release");
});

function preflight(env) {
  const dir = mkdtempSync(join(tmpdir(), "v19-desktop-"));
  const out = join(dir, "out");
  writeFileSync(out, "");
  const script = wrapper.jobs.preflight.steps.find((s) => s.id === "inputs").run;
  const r = spawnSync("bash", ["-c", script], { env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, GITHUB_REF: "refs/tags/desktop-v1.2.3", GITHUB_REF_NAME: "desktop-v1.2.3", GITHUB_SHA: SHA, COMMIT: SHA, EXECUTION: "exec_1", ...env }, encoding: "utf8" });
  return { status: r.status, output: Object.fromEntries(readFileSync(out, "utf8").trim().split("\n").filter(Boolean).map((l) => l.split("="))), text: r.stdout + r.stderr };
}

test("only desktop-release publishes; desktop-candidate builds and verifies only", () => {
  assert.deepEqual(preflight({ STAGE: "desktop-release" }).output, { release_tag: "desktop-v1.2.3", publish: "true" });
  assert.deepEqual(preflight({ STAGE: "desktop-candidate" }).output, { release_tag: "desktop-v1.2.3", publish: "false" });
  assert.equal(preflight({ STAGE: "production" }).status, 1);
});

test("refuses anything but the exact release tag V19 checked", () => {
  assert.equal(preflight({ STAGE: "desktop-release", GITHUB_REF: "refs/heads/main" }).status, 1);
  assert.equal(preflight({ STAGE: "desktop-release", GITHUB_REF: "refs/tags/desktop-v1.2.3-rc1" }).status, 1);
  const moved = preflight({ STAGE: "desktop-release", COMMIT: "b".repeat(40) });
  assert.equal(moved.status, 1);
  assert.match(moved.text, /tag points at/);
  assert.equal(preflight({ STAGE: "desktop-release", EXECUTION: "bad id;" }).status, 1);
});

test("CI on the tagged commit must have passed on main", () => {
  const run = wrapper.jobs.preflight.steps.find((s) => s.name === "The tag is on main and CI on it passed").run;
  assert.match(run, /compare\/\$COMMIT\.\.\.main/);
  assert.match(run, /event=push/);
  assert.match(run, /No CI ran/);
  assert.match(run, /did not pass/);
});

/** A fake V19 API: the request goes through `statuses` on successive reads. */
async function withApi(statuses, policyDecision, fn) {
  const seen = [];
  let reads = 0;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
      const status = statuses[Math.min(reads, statuses.length - 1)];
      if (req.method === "GET") reads += 1;
      const request = { id: "req_1", status, policyDecision, mayProceed: status === "approved", reason: status === "pending" ? "pending" : null };
      res.writeHead(req.url.endsWith("/outcome") ? 200 : req.method === "POST" ? 201 : 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, request }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`, seen);
  } finally {
    server.close();
  }
}

function gate(api, args, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "v19-gate-"));
  const manifest = join(dir, "manifest.json");
  writeFileSync(manifest, JSON.stringify({ assets: [1, 2, 3, 4, 5, 6] }));
  const argv = args[0] === "request" ? ["request", "desktop-v1.2.3", SHA, manifest] : args;
  return new Promise((resolve) => {
    const child = spawn("bash", [GATE, ...argv], { env: { PATH: process.env.PATH, V19_API_URL: api, V19_API_KEY: "key_test", RUNNER_TEMP: env.RUNNER_TEMP ?? dir, V19_GATE_POLL_SECONDS: "0", NO_PROXY: "*", no_proxy: "*", GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "9", ...env } });
    let text = "";
    child.stdout.on("data", (d) => (text += d));
    child.stderr.on("data", (d) => (text += d));
    child.on("close", (status) => resolve({ status, text, dir }));
  });
}

test("waits for a person's approval in V19, naming the exact candidate", async () => {
  await withApi(["pending", "approved"], "require_approval", async (api, seen) => {
    const r = await gate(api, ["request"], { V19_GATE_WAIT_SECONDS: "60" });
    assert.equal(r.status, 0, r.text);
    const ask = seen[0];
    assert.equal(ask.auth, "Bearer key_test");
    assert.equal(ask.body.actionKind, "deploy");
    assert.equal(ask.body.environment, "production");
    assert.match(ask.body.target, /desktop-v1\.2\.3/);
    assert.match(ask.body.summary, /manifest sha256 [0-9a-f]{64}/);
    assert.match(ask.body.summary, /6 verified files/);
    // The run map finds this gate by "(run <id>)" in the summary and "<repository>@" in the target.
    assert.match(ask.body.summary, /\(run 9\)$/);
    assert.ok(ask.body.target.startsWith("o/r@"));
    // The outcome is reported against the same request afterwards.
    const done = await gate(api, ["outcome", "succeeded", "Published"], { RUNNER_TEMP: r.dir });
    assert.equal(done.status, 0);
    assert.equal(seen.at(-1).url, "/api/v1/governance/requests/req_1/outcome");
    assert.equal(seen.at(-1).body.outcome, "succeeded");
  });
});

test("a rejection, or an approval by policy without a person, stops the publication", async () => {
  await withApi(["rejected"], "require_approval", async (api) => {
    const r = await gate(api, ["request"]);
    assert.equal(r.status, 1);
    assert.match(r.text, /did not approve/);
  });
  await withApi(["approved"], "allow", async (api) => {
    const r = await gate(api, ["request"]);
    assert.equal(r.status, 1);
    assert.match(r.text, /always needs a person/);
  });
});

test("a refused read of the decision stops instead of waiting for hours", async () => {
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      if (req.method === "POST") { res.writeHead(201, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, request: { id: "req_1", status: "pending", policyDecision: "require_approval", mayProceed: false } })); return; }
      res.writeHead(403, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "missing_scope", requiredScope: "governance:read" }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const r = await gate(`http://127.0.0.1:${server.address().port}`, ["request"], { V19_GATE_WAIT_SECONDS: "60" });
    assert.equal(r.status, 1);
    assert.match(r.text, /refused to show the decision.*missing_scope/);
  } finally {
    server.close();
  }
});

test("without an API key nothing is published", async () => {
  const r = await gate("http://127.0.0.1:9", ["request"], { V19_API_KEY: "" });
  assert.equal(r.status, 1);
  assert.match(r.text, /cannot approve/);
});
