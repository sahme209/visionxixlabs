// V19-started release to our own server: the wrapper's input checks and its safety rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync, spawn as spawnAsync } from "node:child_process";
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
  const r = spawnSync("bash", ["-c", script], { env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, STAGE: "server-staging", COMMIT: SHA, DIGEST: "", EXECUTION: "exec_1", HAS_SERVER: "true", REGISTRY: "ghcr.io", IMAGE: "ghcr.io/sahme209/visionxixlabs", REGISTRY_USER: "v19-bot", PRODUCTION_HOSTS: "next.visionxixlabs.com", STAGING_HOSTS: "staging.visionxixlabs.com", REDIRECT_HOSTS: "", ...env }, encoding: "utf8" });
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

test("the web addresses are settings: checked in preflight, and the hidden copy refuses once production answers on the live domain", () => {
  assert.equal(inputs({ PRODUCTION_HOSTS: "next.visionxixlabs.com", STAGING_HOSTS: "staging.visionxixlabs.com" }).status, 0);
  assert.equal(inputs({ PRODUCTION_HOSTS: "visionxixlabs.com, www.visionxixlabs.com", STAGING_HOSTS: "staging.visionxixlabs.com" }).status, 0);
  for (const bad of ["", "visionxixlabs.com,www.visionxixlabs.com", "a.com; rm -rf /", "A.com", "x.com'", "-x.com"]) {
    const r = inputs({ PRODUCTION_HOSTS: bad, STAGING_HOSTS: "staging.visionxixlabs.com" });
    assert.notEqual(r.status, 0, bad);
    assert.match(r.text, /host names separated by/);
  }
  const preview = (hosts) => inputs({ STAGE: "server-preview", DIGEST, HOST: "203.0.113.7", LIVE_DOMAIN: "localhost", CUTOVER: "false", PRODUCTION_HOSTS: hosts, STAGING_HOSTS: "staging.visionxixlabs.com" });
  assert.equal(preview("next.visionxixlabs.com").status, 0);
  const live = preview("next.visionxixlabs.com, localhost");
  assert.notEqual(live.status, 0);
  assert.match(live.text, /answers on localhost/);
  // The deploy job sends the same two variables to the server before any slot starts.
  const steps = wf.jobs.deploy.steps.map((s) => s.name);
  const hosts = wf.jobs.deploy.steps.find((s) => /Web addresses/.test(s.name));
  assert.ok(hosts && steps.indexOf(hosts.name) < steps.findIndex((n) => /^Deploy/.test(n)));
  assert.match(hosts.run, /deploy\.sh hosts '\$PRODUCTION_HOSTS' '\$STAGING_HOSTS'/);
  assert.equal(hosts.env.PRODUCTION_HOSTS, wf.jobs.preflight.steps.find((s) => s.id === "inputs").env.PRODUCTION_HOSTS);
});

test("the server script sets the web addresses, refuses odd ones and leaves Caddy alone when nothing changed", () => {
  const dir = mkdtempSync(join(tmpdir(), "v19-hosts-"));
  writeFileSync(join(dir, "deploy.sh"), readFileSync(new URL("deploy/server/deploy.sh", root), "utf8"));
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "docker"), '#!/bin/sh\necho "$@" >> "$(dirname "$0")/../docker.log"\n', { mode: 0o755 });
  const run = (...args) => spawnSync("bash", [join(dir, "deploy.sh"), ...args], { env: { PATH: `${join(dir, "bin")}:${process.env.PATH}` }, encoding: "utf8" });
  writeFileSync(join(dir, ".env"), "PRODUCTION_HOSTS=next.visionxixlabs.com\nSTAGING_HOSTS=staging.visionxixlabs.com\nPRODUCTION_TAG=abc\n");
  assert.equal(run("hosts", "next.visionxixlabs.com", "staging.visionxixlabs.com").status, 0);
  assert.match(run("hosts", "next.visionxixlabs.com", "staging.visionxixlabs.com").stdout, /unchanged/);
  assert.equal(run("hosts", "visionxixlabs.com, www.visionxixlabs.com", "staging.visionxixlabs.com").status, 0);
  const env = readFileSync(join(dir, ".env"), "utf8");
  assert.match(env, /^PRODUCTION_HOSTS=visionxixlabs\.com, www\.visionxixlabs\.com$/m);
  assert.match(env, /^PRODUCTION_TAG=abc$/m);
  assert.equal(env.match(/PRODUCTION_HOSTS=/g).length, 1);
  assert.equal(run("hosts", "x.com; reboot", "staging.visionxixlabs.com").status, 2);
  assert.equal(run("hosts", "", "").status, 2);
  assert.match(readFileSync(join(dir, ".env"), "utf8"), /^PRODUCTION_HOSTS=visionxixlabs\.com, www\.visionxixlabs\.com$/m);
});

test("redirect hosts send visitors to the first production host, like Vercel's www -> apex", () => {
  const dir = mkdtempSync(join(tmpdir(), "v19-redirects-"));
  writeFileSync(join(dir, "deploy.sh"), readFileSync(new URL("deploy/server/deploy.sh", root), "utf8"));
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "docker"), '#!/bin/sh\necho "$@" >> "$(dirname "$0")/../docker.log"\n', { mode: 0o755 });
  const run = (...args) => spawnSync("bash", [join(dir, "deploy.sh"), ...args], { env: { PATH: `${join(dir, "bin")}:${process.env.PATH}` }, encoding: "utf8" });
  writeFileSync(join(dir, ".env"), "PRODUCTION_HOSTS=next.visionxixlabs.com\nSTAGING_HOSTS=staging.visionxixlabs.com\n");
  const site = join(dir, "sites", "redirects.caddy");
  assert.equal(run("hosts", "visionxixlabs.com", "staging.visionxixlabs.com", "www.visionxixlabs.com, next.visionxixlabs.com").status, 0);
  const caddy = readFileSync(site, "utf8");
  assert.match(caddy, /^www\.visionxixlabs\.com, next\.visionxixlabs\.com \{$/m);
  assert.match(caddy, /redir https:\/\/visionxixlabs\.com\{uri\} 308/);
  assert.match(run("hosts", "visionxixlabs.com", "staging.visionxixlabs.com", "www.visionxixlabs.com, next.visionxixlabs.com").stdout, /unchanged/);
  // A host can't both serve and redirect, and junk is refused before anything is written.
  assert.equal(run("hosts", "visionxixlabs.com", "staging.visionxixlabs.com", "visionxixlabs.com").status, 2);
  assert.equal(run("hosts", "visionxixlabs.com", "staging.visionxixlabs.com", "x.com {\n}").status, 2);
  assert.equal(readFileSync(site, "utf8"), caddy);
  // Dropping the redirects removes the file (back to before the cutover).
  assert.equal(run("hosts", "next.visionxixlabs.com", "staging.visionxixlabs.com").status, 0);
  assert.equal(existsSync(site), false);
});

test("the release passes redirect hosts through and warns when the server would have no AI key", () => {
  const ok = inputs({ STAGE: "server-staging", DIGEST, HOST: "203.0.113.7", PRODUCTION_HOSTS: "next.visionxixlabs.com", STAGING_HOSTS: "staging.visionxixlabs.com", REDIRECT_HOSTS: "www.visionxixlabs.com" });
  assert.equal(ok.status, 0, ok.text);
  const both = inputs({ STAGE: "server-staging", DIGEST, HOST: "203.0.113.7", PRODUCTION_HOSTS: "next.visionxixlabs.com", STAGING_HOSTS: "staging.visionxixlabs.com", REDIRECT_HOSTS: "next.visionxixlabs.com" });
  assert.notEqual(both.status, 0);
  assert.match(both.text, /also serves the site/);
  const step = wf.jobs.deploy.steps.find((s) => /Web addresses/.test(s.name));
  assert.match(step.run, /deploy\.sh hosts '\$PRODUCTION_HOSTS' '\$STAGING_HOSTS' '\$REDIRECT_HOSTS'/);
  const settings = wf.jobs.deploy.steps.find((s) => /^Settings for/.test(s.name));
  assert.match(settings.run, /AI_GATEWAY_API_KEY/);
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

test("settings come from Vercel, are compared with V19, or come from V19 with the server's own as fallback", async () => {
  const { createServer } = await import("node:http");
  const step = wf.jobs.deploy.steps.find((s) => s.name.startsWith("Settings for"));
  assert.match(step.env.SOURCE, /vars\.V19_SERVER_SETTINGS_SOURCE \|\| 'vercel'/);
  assert.match(step.env.V19_SETTINGS_KEY, /secrets\.V19_SERVER_SETTINGS_KEY/);
  let v19Vars = { APP: "1", DB: "secret://v19/db" };
  let down = false;
  const server = createServer((req, res) => {
    if (down) { res.writeHead(503); return res.end("{}"); }
    res.setHeader("content-type", "application/json");
    if (req.url.endsWith("/variables")) return res.end(JSON.stringify({ ok: true, variables: v19Vars }));
    return res.end(JSON.stringify({ ok: true, data: { secrets: { db: "pg://x" } } }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const api = `http://127.0.0.1:${server.address().port}`;
  const dir = mkdtempSync(join(tmpdir(), "v19-settings-"));
  mkdirSync(join(dir, "server"));
  // npx stands in for `vercel env pull`; ssh writes the slot file locally (or reports whether one exists).
  writeFileSync(join(dir, "npx"), `#!/bin/bash\nfor a; do case "$prev" in pull) f="$a";; esac; prev="$a"; done\nprintf 'APP="1"\\nDB="pg://x"\\nVERCEL_ENV="production"\\nOLD="z"\\n' > "$f"\n`, { mode: 0o755 });
  writeFileSync(join(dir, "ssh"), `#!/bin/bash\nshift\ncase "$1" in test*) [ -s "${dir}/server/slot.env" ];; *) cat > "${dir}/server/slot.env";; esac\n`, { mode: 0o755 });
  const run = (SOURCE) => new Promise((resolve) => {
    const p = spawnAsync("bash", ["-c", step.run], { cwd: new URL(".", root).pathname, env: { PATH: `${dir}:${process.env.PATH}`, SOURCE, RUNNER_TEMP: dir, GITHUB_STEP_SUMMARY: join(dir, "summary"), STAGE: "server-preview", SLOT: "production", PUBLIC_URL: "https://next.example", CRON_ENABLED: "false", EXECUTION: "dep_1", V19_SETTINGS_KEY: "k", V19_API_URL: api, VERCEL_TOKEN: "t", VERCEL_ORG_ID: "o", VERCEL_PROJECT_ID: "p" } });
    let out = ""; p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
    p.on("close", (status) => resolve({ status, out }));
  });
  const slot = () => readFileSync(join(dir, "server", "slot.env"), "utf8");
  try {
    let r = await run("vercel");
    assert.equal(r.status, 0, r.out);
    assert.match(slot(), /^APP="1"\nDB="pg:\/\/x"\nOLD="z"\nNODE_ENV=production\nNEXTAUTH_URL=https:\/\/next\.example\nV19_CRON_ENABLED=false\n$/);
    r = await run("compare");
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /Missing in V19: OLD\. Only in V19: none\. Different value: none\./);
    assert.doesNotMatch(r.out.replace(/^::add-mask::.*$/gm, ""), /pg:\/\/x/);
    r = await run("v19");
    assert.equal(r.status, 0, r.out);
    assert.match(slot(), /^APP="1"\nDB="pg:\/\/x"\nNODE_ENV=production\n/);
    assert.match(r.out, /from V19/);
    down = true;
    r = await run("v19");
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /keeps the settings already on the server/);
    assert.match(slot(), /^APP="1"\nDB/);
    down = false; v19Vars = { DB: "secret://v19/missing" };
    r = await run("v19");
    assert.notEqual(r.status, 0);
    assert.equal((await run("bogus")).status, 1);
  } finally {
    server.close();
  }
});
