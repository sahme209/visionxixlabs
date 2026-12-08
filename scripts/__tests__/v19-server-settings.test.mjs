// The website server's settings read from V19 itself (variables + V19 Secrets) instead of Vercel.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveSettings, envLine, UNREACHABLE, REFUSED } from "../v19-server-release/settings-from-v19.mjs";

function fake(routes) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, auth: init.headers.authorization });
    const path = new URL(url).pathname;
    const r = routes[path];
    if (r === "down") throw new Error("ECONNREFUSED");
    if (!r) return { ok: false, status: 404, json: async () => ({ ok: false, error: "not_found" }) };
    return { ok: r.status < 400, status: r.status, json: async () => r.body };
  };
  return { fetchImpl, calls };
}
const VARS = "/api/v1/environments/server-preview/variables";
const SECRETS = "/api/v1/deployments/dep_1/secrets";
const base = { api: "https://v19.test", key: "k", environment: "server-preview", execution: "dep_1" };

test("plain variables and V19 secrets become one settings file; host keys are left to the workflow", async () => {
  const masked = [];
  const { fetchImpl, calls } = fake({
    [VARS]: { status: 200, body: { ok: true, digest: "sha256:abc", variables: { APP_NAME: "V19", DATABASE_URL: "secret://v19/database-url", NEXTAUTH_URL: "https://x", VERCEL_ENV: "production", "bad key": "x" } } },
    [SECRETS]: { status: 200, body: { ok: true, data: { secrets: { "database-url": "postgres://u:p@h/db" }, missing: [] } } },
  });
  const r = await resolveSettings({ ...base, fetchImpl, mask: (v) => masked.push(v) });
  assert.deepEqual([...r.settings], [["APP_NAME", "V19"], ["DATABASE_URL", "postgres://u:p@h/db"]]);
  assert.equal(r.plain, 1); assert.equal(r.secrets, 1); assert.equal(r.digest, "sha256:abc");
  assert.deepEqual(masked, ["postgres://u:p@h/db"]);
  assert.ok(calls.every((c) => c.auth === "Bearer k"));
});

test("no secret request when nothing points at V19 Secrets", async () => {
  const { fetchImpl, calls } = fake({ [VARS]: { status: 200, body: { ok: true, variables: { A: "1" } } } });
  const r = await resolveSettings({ ...base, execution: "", fetchImpl });
  assert.equal(r.settings.get("A"), "1");
  assert.equal(calls.length, 1);
});

test("refuses half a configuration: missing secret, withheld credential, conflicts, empty, no record", async () => {
  const cases = [
    [{ [VARS]: { status: 200, body: { ok: true, variables: { S: "secret://v19/s" } } }, [SECRETS]: { status: 200, body: { ok: true, data: { secrets: {} } } } }, base, /no value for s/],
    [{ [VARS]: { status: 200, body: { ok: true, variables: { A: "1" }, withheld: ["TOKEN"] } } }, base, /withheld TOKEN/],
    [{ [VARS]: { status: 200, body: { ok: true, variables: { A: "1" }, conflicts: [{ key: "A" }] } } }, base, /disagree on A/],
    [{ [VARS]: { status: 200, body: { ok: true, variables: {} } } }, base, /no settings/],
    [{ [VARS]: { status: 200, body: { ok: true, variables: { S: "secret://v19/s" } } } }, { ...base, execution: "" }, /no V19 deployment record/],
    [{ [VARS]: { status: 403, body: { ok: false, error: "insufficient_scope", requiredScope: "pipeline:read" } } }, base, /needs pipeline:read/],
  ];
  for (const [routes, args, msg] of cases) {
    const { fetchImpl } = fake(routes);
    await assert.rejects(resolveSettings({ ...args, fetchImpl }), (e) => e.code === REFUSED && msg.test(e.message));
  }
  await assert.rejects(resolveSettings({ ...base, key: "", fetchImpl: fake({}).fetchImpl }), (e) => e.code === REFUSED);
});

test("V19 unreachable or failing is reported apart, so the server can keep its current settings", async () => {
  for (const r of ["down", { status: 503, body: { ok: false } }, { status: 429, body: {} }]) {
    const { fetchImpl } = fake({ [VARS]: r });
    await assert.rejects(resolveSettings({ ...base, fetchImpl }), (e) => e.code === UNREACHABLE);
  }
});

test("env lines use the quoted form vercel env pull writes", () => {
  assert.equal(envLine("A", 'x"y\\z\nw'), 'A="x\\"y\\\\z\\nw"');
});
