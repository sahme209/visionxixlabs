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
  assert.match(published, /server-production\|server-preview\).*production never builds/);
  const steps = wf.jobs.deploy.steps.map((s) => s.name);
  assert.ok(steps.includes("Production runs only what staging ran"));
  assert.ok(steps.indexOf("Production runs only what staging ran") < steps.findIndex((n) => n.startsWith("Deploy")));
  assert.match(wf.jobs.deploy.steps.find((s) => s.name.startsWith("Deploy")).run, /V19_IMAGE='\$IMAGE' \/opt\/v19\/deploy\.sh '\$SLOT' '\$COMMIT' '\$BUILT'/);
});

function inputs(env) {
  const dir = mkdtempSync(join(tmpdir(), "v19-server-"));
  const out = join(dir, "out");
  writeFileSync(out, "");
  const script = wf.jobs.preflight.steps.find((s) => s.id === "inputs").run;
  const r = spawnSync("bash", ["-c", script], { env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, STAGE: "server-staging", COMMIT: SHA, DIGEST: "", EXECUTION: "exec_1", HAS_SERVER: "true", REGISTRY: "ghcr.io", IMAGE: "ghcr.io/sahme209/visionxixlabs", REGISTRY_USER: "v19-bot", ...env }, encoding: "utf8" });
  return { status: r.status, text: r.stdout + r.stderr, out: readFileSync(out, "utf8") };
}

test("each V19 environment maps to one server slot", () => {
  assert.match(inputs({ STAGE: "server-image", HAS_SERVER: "false" }).out, /^slot=$/m);
  assert.match(inputs({ STAGE: "server-staging" }).out, /^slot=staging$/m);
  assert.match(inputs({ STAGE: "server-production", DIGEST }).out, /^slot=production$/m);
  assert.match(inputs({ STAGE: "server-preview", DIGEST, HOST: "203.0.113.7", LIVE_DOMAIN: "localhost" }).out, /^slot=production$/m);
});

test("server-preview serves only the hidden copy: it refuses once the production slot could be live", () => {
  const preview = (env) => inputs({ STAGE: "server-preview", DIGEST, HOST: "203.0.113.7", LIVE_DOMAIN: "localhost", CUTOVER: "false", ...env });
  assert.equal(preview({}).status, 0);
  const cutover = preview({ CUTOVER: "true" });
  assert.notEqual(cutover.status, 0);
  assert.match(cutover.text, /server-production instead/);
  const live = preview({ HOST: "127.0.0.1" });
  assert.notEqual(live.status, 0);
  assert.match(live.text, /points at the server/);
  const unknown = preview({ LIVE_DOMAIN: "no-such-host.invalid" });
  assert.notEqual(unknown.status, 0);
  assert.match(unknown.text, /Could not resolve/);
  // server-production keeps its own path and is never subject to these checks.
  assert.equal(inputs({ STAGE: "server-production", DIGEST, CUTOVER: "true", HOST: "127.0.0.1", LIVE_DOMAIN: "localhost" }).status, 0);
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
  const SRC = `sha256:${"e".repeat(64)}`;
  assert.equal(run({ BUILT: DIGEST, SOURCE: SRC, DIGEST: SRC }).status, 0);
  assert.notEqual(run({ BUILT: DIGEST, SOURCE: SRC, DIGEST: `sha256:${"d".repeat(64)}` }).status, 0);
  assert.notEqual(run({ BUILT: DIGEST, SOURCE: "", DIGEST: `sha256:${"d".repeat(64)}` }).status, 0);
});

test("preflight recomputes the commit's source-archive digest the same way CI reports it", () => {
  const step = wf.jobs.preflight.steps.find((s) => s.name === "Source-archive digest of the commit").run;
  assert.match(step, /git archive --format=tar "\$COMMIT" \| sha256sum/);
  assert.equal(wf.jobs.preflight.outputs.source, "${{ steps.source.outputs.digest }}");
  assert.equal(wf.jobs.deploy.env.SOURCE, "${{ needs.preflight.outputs.source }}");
});

test("scheduled jobs stay off on the server unless the cutover variable is set, and only for production", () => {
  const env = wf.jobs.deploy.env.CRON_ENABLED;
  assert.match(env, /slot == 'production' && vars\.V19_SERVER_CRON_ENABLED == 'true' && 'true' \|\| 'false'/);
  const settings = wf.jobs.deploy.steps.find((s) => s.name.startsWith("Settings for")).run;
  assert.match(settings, /V19_CRON_ENABLED=\$CRON_ENABLED/);
  assert.match(settings, /grep -vE '\^\(VERCEL\|VERCEL_\[A-Z0-9_\]\*\|NEXTAUTH_URL\|NODE_ENV\|V19_CRON_ENABLED\)='/);
});

test("the registry login lasts only for the deploy, and the token is never written into a file", () => {
  const names = wf.jobs.deploy.steps.map((s) => s.name);
  assert.ok(names.indexOf("Registry login for this deploy only") < names.findIndex((n) => n.startsWith("Deploy")));
  assert.match(wf.jobs.deploy.steps.find((s) => s.name === "Status").run, /docker logout '\$REGISTRY'/);
  assert.equal(wf.jobs.deploy.permissions.packages, "read");
});

test("the image registry is one setting: GitHub's by default, V19 Code's own when set, and odd values are refused", () => {
  for (const flow of [wf, image]) {
    assert.match(flow.env.REGISTRY, /vars\.V19_IMAGE_REGISTRY \|\| 'ghcr\.io'/);
    assert.match(flow.env.IMAGE, /vars\.V19_IMAGE_PATH \|\| 'sahme209\/visionxixlabs'/);
  }
  assert.match(wf.jobs.deploy.steps.find((s) => s.name === "Registry login for this deploy only").run, /secrets\.V19_REGISTRY_TOKEN \|\| github\.token/);
  assert.equal(inputs({ REGISTRY: "code.example.com:3000", IMAGE: "code.example.com:3000/acme/visionxixlabs" }).status, 0);
  assert.notEqual(inputs({ REGISTRY: "evil'; rm -rf /" }).status, 0);
  assert.notEqual(inputs({ IMAGE: "ghcr.io/x y" }).status, 0);
  assert.notEqual(inputs({ REGISTRY_USER: "a$(id)" }).status, 0);
  // A V19 dispatch runs as the GitHub App, so the default user is its bot login.
  assert.equal(inputs({ REGISTRY_USER: "v19-change-safety[bot]" }).status, 0);
  assert.notEqual(inputs({ REGISTRY_USER: "a[bot]x" }).status, 0);
  assert.notEqual(inputs({ REGISTRY_USER: "[bot]" }).status, 0);
});

test("the server script keeps the chosen registry for rollbacks and refuses odd image names", () => {
  const dir = mkdtempSync(join(tmpdir(), "v19-deploy-"));
  writeFileSync(join(dir, "deploy.sh"), readFileSync(new URL("deploy/server/deploy.sh", root), "utf8"));
  const run = (env, ...args) => spawnSync("bash", [join(dir, "deploy.sh"), ...args], { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" });
  assert.equal(run({ V19_IMAGE: "Bad Image" }, "current", "production").status, 2);
  assert.equal(run({ V19_IMAGE: "code.example.com/acme/visionxixlabs" }, "current", "production").status, 0);
  assert.match(readFileSync(join(dir, ".env"), "utf8"), /^V19_IMAGE=code\.example\.com\/acme\/visionxixlabs$/m);
  assert.equal(run({}, "current", "production").status, 0);
  assert.equal(readFileSync(join(dir, ".env"), "utf8").match(/V19_IMAGE=/g).length, 1);
  const compose = readFileSync(new URL("deploy/server/docker-compose.yml", root), "utf8");
  assert.equal(compose.match(/image: \$\{V19_IMAGE:-ghcr\.io\/sahme209\/visionxixlabs\}:/g).length, 3);
});
