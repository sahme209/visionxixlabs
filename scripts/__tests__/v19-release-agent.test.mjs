import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, stageBody, idempotencyKey, judge, release } from "../v19-release-agent/release.mjs";

const opts = parseArgs(["--repo", "acme/app", "--ref", "release/x", "--pr", "12"]);

test("defaults to development, staging, production over https", () => {
  assert.deepEqual(opts.envs, ["development", "staging", "production"]);
  assert.equal(opts.api, "https://visionxixlabs.com");
  assert.throws(() => parseArgs(["--repo", "acme/app", "--ref", "x", "--api", "http://evil.example"]));
  assert.throws(() => parseArgs(["--ref", "x"]));
});

test("later stages promote the earlier deployment and keep distinct idempotency keys", () => {
  assert.deepEqual(stageBody(opts, "development", null), { repository: "acme/app", environment: "development", ref: "release/x", refKind: "branch", pullRequestNumber: 12 });
  assert.equal(stageBody(opts, "staging", "exec-1").promotedFromExecutionId, "exec-1");
  assert.notEqual(idempotencyKey(opts, "staging", "exec-1"), idempotencyKey(opts, "staging", "exec-2"));
  assert.ok(idempotencyKey(opts, "production", "exec-2").length >= 8);
});

test("only a successful completed run moves on", () => {
  assert.equal(judge({ status: "in_progress" }), "wait");
  assert.equal(judge({ status: "completed", conclusion: "success" }), "next");
  assert.equal(judge({ status: "completed", conclusion: "failure" }), "stop");
});

function fakeV19(outcomes) {
  const calls = [];
  let n = 0;
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.Authorization });
    if (init.method === "POST") { n += 1; return { ok: true, status: 200, json: async () => ({ ok: true, data: { execution: { id: `exec-${n}` } } }) }; }
    const id = url.split("/").pop();
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { status: "completed", conclusion: outcomes[id] ?? "success", sourceCommitSha: "abc" } }) };
  };
  return { calls, fetchImpl };
}

test("releases stage by stage, promoting each from the one before", async () => {
  const v = fakeV19({});
  const done = await release(opts, "k", { fetchImpl: v.fetchImpl, log: () => {}, pollMs: 0 });
  assert.deepEqual(done.map((d) => d.environment), ["development", "staging", "production"]);
  const posts = v.calls.filter((c) => c.method === "POST");
  assert.deepEqual(posts.map((p) => p.body.promotedFromExecutionId ?? null), [null, "exec-1", "exec-2"]);
  assert.ok(v.calls.every((c) => c.auth === "Bearer k"));
});

test("a failed stage stops the release before the next one", async () => {
  const v = fakeV19({ "exec-2": "failure" });
  await assert.rejects(release(opts, "k", { fetchImpl: v.fetchImpl, log: () => {}, pollMs: 0 }), /staging: deployment exec-2 ended failure/);
  assert.equal(v.calls.filter((c) => c.method === "POST").length, 2);
});

test("a refusal stops the release without retrying", async () => {
  const fetchImpl = async () => ({ ok: false, status: 422, json: async () => ({ ok: false, error: "branch_policy_tests_failed" }) });
  await assert.rejects(release(opts, "k", { fetchImpl, log: () => {}, pollMs: 0 }), /development: V19 refused the deploy \(422 branch_policy_tests_failed\)/);
});

test("release tags deploy as tags", () => {
  const tagged = parseArgs(["--repo", "acme/app", "--ref", "desktop-v0.1.32", "--envs", "desktop-candidate"]);
  assert.equal(stageBody(tagged, "desktop-candidate", null).refKind, "tag");
  assert.equal(stageBody(opts, "development", null).refKind, "branch");
  assert.throws(() => parseArgs(["--repo", "acme/app", "--ref", "x", "--ref-kind", "sha"]));
});
