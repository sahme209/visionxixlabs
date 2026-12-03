// V19-started release to our own server: the wrapper's input checks and its safety rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { parse } from "yaml";

const root = new URL("../../", import.meta.url);
const wf = parse(readFileSync(new URL(".github/workflows/v19-server-release.yml", root), "utf8"));
const image = parse(readFileSync(new URL(".github/workflows/v19-server-image.yml", root), "utf8"));
const SHA = "b".repeat(40);
const DIGEST = `sha256:${"c".repeat(64)}`;

test("V19 starts it with exactly the four inputs it sends every workflow target", () => {
  assert.deepEqual(Object.keys(wf.on), ["workflow_dispatch"]);
  assert.deepEqual(Object.keys(wf.on.workflow_dispatch.inputs), ["environment", "commit", "digest", "v19_execution"]);
});

test("the image is built by the same reusable workflow, with no shared concurrency group", () => {
  assert.equal(wf.jobs.image.uses, "./.github/workflows/v19-server-image.yml");
  assert.equal(wf.jobs.image.permissions.packages, "write");
  assert.ok(image.on.workflow_call && image.on.workflow_dispatch);
  assert.notEqual(wf.concurrency.group, image.concurrency.group);
});

test("build machines can move to our own runners through repository variables", () => {
  const runsOn = image.jobs.build["runs-on"];
  assert.match(runsOn, /vars\.V19_RUNNER_ARM64 \|\| 'ubuntu-24\.04-arm'/);
  assert.match(runsOn, /vars\.V19_RUNNER_AMD64 \|\| 'ubuntu-24\.04'/);
});

test("production never builds and only runs what staging runs", () => {
  const published = wf.jobs.preflight.steps.find((s) => s.id === "image").run;
  assert.match(published, /server-production.*production never builds/);
  const steps = wf.jobs.deploy.steps.map((s) => s.name);
  assert.ok(steps.includes("Production runs only what staging ran"));
  assert.ok(steps.indexOf("Production runs only what staging ran") < steps.findIndex((n) => n.startsWith("Deploy")));
  assert.match(wf.jobs.deploy.steps.find((s) => s.name.startsWith("Deploy")).run, /deploy\.sh "\$SLOT" "\$COMMIT" "\$BUILT"/);
});

function inputs(env) {
  const dir = mkdtempSync(join(tmpdir(), "v19-server-"));
  const out = join(dir, "out");
  writeFileSync(out, "");
  const script = wf.jobs.preflight.steps.find((s) => s.id === "inputs").run;
  const r = spawnSync("bash", ["-c", script], { env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, STAGE: "server-staging", COMMIT: SHA, DIGEST: "", EXECUTION: "exec_1", HAS_SERVER: "true", ...env }, encoding: "utf8" });
  return { status: r.status, text: r.stdout + r.stderr, out: readFileSync(out, "utf8") };
}

test("each V19 environment maps to one server slot", () => {
  assert.match(inputs({ STAGE: "server-image", HAS_SERVER: "false" }).out, /^slot=$/m);
  assert.match(inputs({ STAGE: "server-staging" }).out, /^slot=staging$/m);
  assert.match(inputs({ STAGE: "server-production", DIGEST }).out, /^slot=production$/m);
});

test("bad inputs and a missing server are refused before anything runs", () => {
  assert.notEqual(inputs({ STAGE: "production" }).status, 0);
  assert.notEqual(inputs({ COMMIT: "main" }).status, 0);
  assert.notEqual(inputs({ DIGEST: "sha256:short" }).status, 0);
  assert.notEqual(inputs({ EXECUTION: "x; rm -rf /" }).status, 0);
  const noServer = inputs({ HAS_SERVER: "false" });
  assert.notEqual(noServer.status, 0);
  assert.match(noServer.text, /not connected yet/);
});

test("the deploy refuses an image whose digest differs from the one V19 checked", () => {
  const script = wf.jobs.deploy.steps.find((s) => s.name === "The image is the one V19 checked").run;
  const run = (env) => spawnSync("bash", ["-c", script], { env: { PATH: process.env.PATH, COMMIT: SHA, SLOT: "production", IMAGE: "img", ...env }, encoding: "utf8" });
  assert.equal(run({ BUILT: DIGEST, DIGEST }).status, 0);
  assert.equal(run({ BUILT: DIGEST, DIGEST: "" }).status, 0);
  assert.notEqual(run({ BUILT: DIGEST, DIGEST: `sha256:${"d".repeat(64)}` }).status, 0);
  assert.notEqual(run({ BUILT: "", DIGEST: "" }).status, 0);
});
