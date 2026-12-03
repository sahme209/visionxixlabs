// V19 Code phase 1 ops scripts. Run: node --test scripts/__tests__/forge-scripts.test.mjs
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { forgeOrigin, mirrorRepositories, parseArgs } from "../forge/mirror-github.mjs";
import { evaluateStandbyCopies, parseCheckArgs } from "../forge/check-standby.mjs";

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function fakeFetch(...responses) {
  const calls = [];
  const fn = async (url, init) => { calls.push([url, init]); return responses.shift(); };
  fn.calls = calls;
  return fn;
}

describe("mirror-github", () => {
  it("validates arguments and the server address", () => {
    assert.deepEqual(parseArgs(["acme/app", "--apply", "--owner", "v19"]), { repos: ["acme/app"], apply: true, owner: "v19", interval: "10m0s" });
    assert.throws(() => parseArgs([]), /at least one/);
    assert.throws(() => parseArgs(["not-a-repo"]), /owner\/name/);
    assert.throws(() => parseArgs(["acme/app", "--interval", "soon"]), /--interval/);
    assert.equal(forgeOrigin("https://code.example.com/"), "https://code.example.com");
    assert.throws(() => forgeOrigin("http://code.example.com"), /https:\/\//);
    assert.throws(() => forgeOrigin("https://code.example.com/git"), /no path/);
  });

  it("plans in a dry run and never creates anything", async () => {
    const fetchImpl = fakeFetch(json(404, {}));
    const results = await mirrorRepositories({ origin: "https://f.test", token: "t", repos: ["acme/app"], owner: "v19", interval: "10m0s", apply: false, fetchImpl });
    assert.deepEqual(results, [{ repo: "acme/app", outcome: "planned", target: "v19/app" }]);
    assert.equal(fetchImpl.calls.length, 1);
  });

  it("creates a private, code-only pull mirror with --apply", async () => {
    const fetchImpl = fakeFetch(json(404, {}), json(201, { full_name: "v19/app" }));
    const results = await mirrorRepositories({ origin: "https://f.test", token: "t", githubToken: "gh-read", repos: ["acme/app"], owner: "v19", interval: "10m0s", apply: true, fetchImpl });
    assert.equal(results[0].outcome, "created");
    const [url, init] = fetchImpl.calls[1];
    assert.equal(new URL(String(url)).pathname, "/api/v1/repos/migrate");
    assert.equal(init.method, "POST");
    const body = JSON.parse(init.body);
    assert.deepEqual(
      [body.clone_addr, body.mirror, body.private, body.repo_owner, body.repo_name, body.issues, body.pull_requests, body.releases, body.auth_token],
      ["https://github.com/acme/app.git", true, true, "v19", "app", false, false, false, "gh-read"],
    );
  });

  it("leaves existing mirrors alone and refuses to touch a non-mirror repository", async () => {
    const fetchImpl = fakeFetch(json(200, { mirror: true }), json(200, { mirror: false }));
    const results = await mirrorRepositories({ origin: "https://f.test", token: "t", repos: ["acme/a", "acme/b"], owner: "v19", interval: "10m0s", apply: true, fetchImpl });
    assert.deepEqual(results.map((r) => r.outcome), ["exists", "refused"]);
    assert.equal(fetchImpl.calls.length, 2);
  });
});

describe("check-standby", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  const mirror = (name, minutesAgo) => ({ full_name: name, mirror: true, mirror_interval: "10m0s", mirror_updated: new Date(now.getTime() - minutesAgo * 60_000).toISOString() });

  it("passes only when every copy is fresh and every required copy exists", () => {
    assert.equal(evaluateStandbyCopies({ mirrors: [mirror("v19/visionxixlabs", 5)], require: ["v19/visionxixlabs"], maxMinutes: 60, now }).ok, true);
    const missing = evaluateStandbyCopies({ mirrors: [mirror("v19/visionxixlabs", 5)], require: ["v19/v19-deploy-sandbox"], maxMinutes: 60, now });
    assert.equal(missing.ok, false);
    assert.deepEqual(missing.missing, ["v19/v19-deploy-sandbox"]);
    const late = evaluateStandbyCopies({ mirrors: [mirror("v19/visionxixlabs", 30)], require: [], maxMinutes: 60, now });
    assert.equal(late.ok, false);
    assert.equal(late.rows[0].state, "late");
    assert.equal(evaluateStandbyCopies({ mirrors: [], require: [], maxMinutes: 60, now }).ok, false);
  });

  it("validates arguments", () => {
    assert.deepEqual(parseCheckArgs(["--require", "v19/app", "--max-minutes", "30"]), { require: ["v19/app"], maxMinutes: 30 });
    assert.throws(() => parseCheckArgs(["--max-minutes", "0"]));
    assert.throws(() => parseCheckArgs(["--require", "bad"]));
  });
});
