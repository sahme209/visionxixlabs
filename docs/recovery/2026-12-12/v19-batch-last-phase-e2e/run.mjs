// End-to-end proof of V19 Batch (last phase): real Next server + Postgres 17 + TWO real V19 Hosting agents running
// tasks in Docker. Covers a task's own image and server, values passed between tasks, run settings, clean-up and
// on-failure tasks, tasks that wait for data, schedules in a time zone, and tasks from before servers per task.
const BASE = "http://localhost:3303";
const fs = await import("node:fs/promises");
const ids = JSON.parse(await fs.readFile("/tmp/e2e-ids.json", "utf8"));
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok, detail: String(detail).slice(0, 300) }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${String(detail).slice(0, 300)}` : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function signIn(email, userId) {
  const jar = new Map();
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  const keep = (res) => { for (const c of res.headers.getSetCookie?.() ?? []) { const [kv] = c.split(";"); const i = kv.indexOf("="); jar.set(kv.slice(0, i), kv.slice(i + 1)); } };
  let res = await fetch(`${BASE}/api/auth/csrf`); keep(res); const { csrfToken } = await res.json();
  res = await fetch(`${BASE}/api/auth/callback/credentials`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookie() }, body: new URLSearchParams({ csrfToken, email, password: "Passw0rd!e2e", json: "true" }) });
  keep(res);
  jar.set("axiom.workspace.v1", encodeURIComponent(JSON.stringify({ userId, organizationId: ids.ws })));
  return {
    get: async (q = "") => (await fetch(`${BASE}/api/control/batch${q ? `?${q}` : ""}`, { headers: { cookie: cookie() } })).json(),
    post: async (body) => (await fetch(`${BASE}/api/control/batch`, { method: "POST", headers: { cookie: cookie(), "content-type": "application/json", origin: BASE }, body: JSON.stringify(body) })).json(),
  };
}
const alice = await signIn("alice@acme.test", "u_alice");
const bob = await signIn("bob@acme.test", "u_bob");
const { execSync } = await import("node:child_process");
const sql = (q) => execSync(`docker exec v19pg psql -U postgres -d v19e2e -At -c ${JSON.stringify(q)}`).toString().trim();
const base = { serverId: "srv_e2e", image: "alpine:3.20", schedule: null };
const propose = (def, reason = "Test") => alice.post({ action: "propose", definition: def, reason });
async function approve(def, reason = "Test") {
  const r = await propose(def, reason);
  if (!r.ok) return r;
  const a = await bob.post({ action: "decide", changeId: r.data.changeId, decision: "approve" });
  return a.ok ? { ok: true, data: { flowId: r.data.flowId } } : a;
}
async function waitFor(fn, ms = 180_000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(3000); } }
const finished = (runId, ms) => waitFor(async () => { const d = await alice.get(`run=${runId}`); return d.ok && ["succeeded", "failed", "cancelled"].includes(d.data.run.status) ? d.data : null; }, ms);
const task = (d, name) => d?.tasks.find((t) => t.taskName === name);

// ---- refusals ----
let r = await propose({ ...base, name: "bad-zone", schedule: "0 2 * * *", timezone: "Mars/Olympus", tasks: [{ name: "x", command: "true" }] });
check("an unknown time zone is refused", !r.ok && r.error === "timezone_invalid", r.error);
r = await propose({ ...base, name: "bad-wait", tasks: [{ name: "x", command: "true", retries: 2, waitFor: {} }] });
check("a waiting task with retries is refused", !r.ok && r.error === "task_wait_with_retries", r.error);
r = await propose({ ...base, name: "bad-when", tasks: [{ name: "x", command: "true", runWhen: "all_done" }] });
check("a clean-up task with nothing upstream is refused", !r.ok && r.error === "task_run_when_needs_dependency", r.error);
r = await propose({ ...base, name: "bad-server", tasks: [{ name: "x", command: "true", serverId: "srv_nope" }] });
check("a task on a server that isn't in the workspace is refused, by task name", !r.ok && r.error === "task_server_not_found" && r.detail === "x", `${r.error} ${r.detail}`);
r = await propose({ ...base, name: "bad-param", params: { DB_PASSWORD: "x" }, tasks: [{ name: "x", command: "true" }] });
check("a credential-named run setting is refused", !r.ok && r.error === "params_credential_named", r.error);

// ---- 1. two servers, two images, values handed on, run settings, clean-up, on-failure skipped ----
const fan = { ...base, name: "fan-out", params: { REGION: "us", MODE: "daily" }, tasks: [
  { name: "extract", command: 'echo "region=$V19_PARAM_REGION mode=$V19_PARAM_MODE"; echo "##v19-output rows=42"; echo "##v19-output file=/data/$V19_PARAM_REGION.csv"' },
  { name: "load", command: 'echo "got $V19_OUT_EXTRACT_ROWS rows from $V19_OUT_EXTRACT_FILE"; busybox | head -1', dependsOn: ["extract"], image: "busybox:1.36", serverId: "srv_e2e2" },
  { name: "report", command: 'echo "report sees $V19_OUT_EXTRACT_ROWS"', dependsOn: ["load"] },
  { name: "cleanup", command: "echo cleaned", dependsOn: ["load"], runWhen: "all_done" },
  { name: "tell-team", command: "echo paging", dependsOn: ["load"], runWhen: "any_failed" },
] };
r = await approve(fan, "Fan out over two servers");
check("a flow with tasks on two servers is approved", r.ok, JSON.stringify(r).slice(0, 200));
const fanId = r.data.flowId;
r = await alice.post({ action: "run", flowId: fanId, params: { COMMAND: "rm -rf /" } });
check("a run setting the approved version doesn't declare is refused", !r.ok && r.error === "params_unknown", r.error);
r = await alice.post({ action: "run", flowId: fanId, params: { REGION: "eu" } });
check("a run starts with a declared setting changed", r.ok, JSON.stringify(r).slice(0, 200));
let d = await finished(r.data.runId);
check("the run succeeded", d?.run.status === "succeeded", d?.run.status);
check("the first task saw the changed setting and the default of the other", task(d, "extract")?.logTail.includes("region=eu mode=daily"), task(d, "extract")?.logTail.slice(-200));
check("the first task's values are stored", task(d, "extract")?.outputs?.rows === "42" && task(d, "extract")?.outputs?.file === "/data/eu.csv" && Object.keys(task(d, "extract")?.outputs ?? {}).length === 2, JSON.stringify(task(d, "extract")?.outputs));
check("the second task ran on the second server", task(d, "load")?.serverId === "srv_e2e2" && task(d, "extract")?.serverId === "srv_e2e", `${task(d, "extract")?.serverId} ${task(d, "load")?.serverId}`);
check("the second task ran in its own image", /· busybox:1\.36/.test(task(d, "load")?.logTail ?? "") && /BusyBox v1\.36/.test(task(d, "load")?.logTail ?? ""), task(d, "load")?.logTail.slice(0, 200));
check("the second task read the first task's values", task(d, "load")?.logTail.includes("got 42 rows from /data/eu.csv"), task(d, "load")?.logTail.slice(-200));
check("a task two steps down reads them too", task(d, "report")?.logTail.includes("report sees 42"));
check("the clean-up task ran", task(d, "cleanup")?.status === "succeeded" && task(d, "cleanup")?.logTail.includes("cleaned"));
check("the on-failure task was skipped, not failed", task(d, "tell-team")?.status === "skipped", task(d, "tell-team")?.status);
const ev = d?.run.evidence;
check("the sealed record holds the setting, the values and the other server", ev?.params?.REGION === "eu" && !("MODE" in (ev?.params ?? {})) && ev?.tasks.find((t) => t.name === "extract")?.outputs?.rows === "42" && ev?.tasks.find((t) => t.name === "load")?.serverId === "srv_e2e2", JSON.stringify(ev).slice(0, 300));
check("the audit log says which setting was changed", sql(`select summary from "AuditEvent" where kind='batch.run_started' and "subjectId"='${fanId}' order by "createdAt" desc limit 1`).includes("REGION=eu"));

// ---- 2. a failure: downstream stops, clean-up and the on-failure task still run, the run is failed ----
const failing = { ...base, name: "fails", tasks: [
  { name: "extract", command: "echo boom; exit 3" },
  { name: "load", command: "echo never", dependsOn: ["extract"] },
  { name: "cleanup", command: "echo cleaned", dependsOn: ["load"], runWhen: "all_done" },
  { name: "tell-team", command: "echo paging", dependsOn: ["load"], runWhen: "any_failed" },
] };
r = await approve(failing, "Failing flow");
r = await alice.post({ action: "run", flowId: r.data.flowId });
d = await finished(r.data.runId);
check("after a failure the downstream task does not run", task(d, "load")?.status === "upstream_failed" && task(d, "extract")?.status === "failed", `${task(d, "extract")?.status} ${task(d, "load")?.status}`);
check("the clean-up and on-failure tasks both ran", task(d, "cleanup")?.status === "succeeded" && task(d, "tell-team")?.status === "succeeded" && task(d, "tell-team")?.logTail.includes("paging"), `${task(d, "cleanup")?.status} ${task(d, "tell-team")?.status}`);
check("the run is still failed", d?.run.status === "failed", d?.run.status);

// ---- 3. a task that waits for data ----
const waits = { ...base, name: "waits", tasks: [
  { name: "data-ready", command: 'echo "check $V19_ATTEMPT"; [ "$V19_ATTEMPT" -ge 3 ]', timeoutMinutes: 2, waitFor: { everySeconds: 15, timeoutMinutes: 10 } },
  { name: "load", command: "echo loading", dependsOn: ["data-ready"] },
] };
r = await approve(waits, "Wait for data");
r = await alice.post({ action: "run", flowId: r.data.flowId });
const waitRun = r.data.runId;
const mid = await waitFor(async () => { const x = await alice.get(`run=${waitRun}`); const t = task(x.data, "data-ready"); return t?.status === "queued" && t.attempts.at(-1)?.status === "not_yet" ? x.data : null; }, 90_000);
check("a check that says 'not yet' is not a failure: the task waits and the run keeps going", mid !== null && mid.run.status === "running" && task(mid, "load")?.status === "waiting", JSON.stringify(task(mid, "data-ready")?.attempts));
d = await finished(waitRun, 240_000);
const dr = task(d, "data-ready");
check("it succeeds on the check that finds the data (the third)", d?.run.status === "succeeded" && dr?.attempt === 3 && dr.attempts.at(-1)?.status === "succeeded", `${d?.run.status} attempt ${dr?.attempt}`);
check("the task after it ran", task(d, "load")?.logTail.includes("loading"));
check("the 'not yet' checks are recorded as such", dr?.attempts.filter((a) => a.status === "not_yet").length === 2 && /attempt 1 not ready yet/.test(dr.logTail), JSON.stringify(dr?.attempts.map((a) => a.status)));

const never = { ...base, name: "waits-forever", tasks: [{ name: "data-ready", command: "false", waitFor: { everySeconds: 15, timeoutMinutes: 1 } }, { name: "load", command: "echo loading", dependsOn: ["data-ready"] }] };
r = await approve(never, "Data never comes");
r = await alice.post({ action: "run", flowId: r.data.flowId });
d = await finished(r.data.runId, 240_000);
check("when the time runs out the waiting task fails and says why", d?.run.status === "failed" && task(d, "data-ready")?.attempts.at(-1)?.reason === "wait_timed_out" && task(d, "load")?.status === "upstream_failed", JSON.stringify(task(d, "data-ready")?.attempts.at(-1)));
check("many checks stay a short record (first and latest)", (task(d, "data-ready")?.attempts.length ?? 99) <= 3 && task(d, "data-ready")?.attempt >= 3, `${task(d, "data-ready")?.attempts.length} records, ${task(d, "data-ready")?.attempt} checks`);

// ---- 4. schedule in a time zone ----
r = await approve({ ...base, name: "ny-nightly", schedule: "30 2 * * *", timezone: "America/New_York", tasks: [{ name: "x", command: "true" }] }, "New York nightly");
const overview = await alice.get();
const ny = overview.data.flows.find((f) => f.id === r.data.flowId);
const wall = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ny.nextRunAt));
check("a schedule in a time zone is due at that zone's wall-clock time", wall === "02:30" && new Date(ny.nextRunAt) > new Date(), `${ny.nextRunAt} = ${wall} in New York`);

// ---- 5. a retry keeps the values the carried-over task handed on ----
const carry = { ...base, name: "carry", tasks: [{ name: "a", command: 'echo "##v19-output v=7"' }, { name: "b", command: 'echo "saw $V19_OUT_A_V"; sleep 300', dependsOn: ["a"] }] };
r = await approve(carry, "Carry values");
const carryId = r.data.flowId;
r = await alice.post({ action: "run", flowId: carryId });
const firstRun = r.data.runId;
await waitFor(async () => { const x = await alice.get(`run=${firstRun}`); return task(x.data, "b")?.logTail?.includes("saw 7") ? x : null; }, 120_000);
await alice.post({ action: "cancel", runId: firstRun });
d = await finished(firstRun, 60_000);
check("the first run was cancelled with its first task done", d?.run.status === "cancelled" && task(d, "a")?.status === "succeeded", d?.run.status);
r = await alice.post({ action: "retry", runId: firstRun });
check("the retry carries the finished task over", r.ok && r.data.carried.includes("a") && r.data.rerun.includes("b"), JSON.stringify(r).slice(0, 200));
const secondRun = r.data.runId;
const again = await waitFor(async () => { const x = await alice.get(`run=${secondRun}`); return task(x.data, "b")?.logTail?.includes("saw 7") ? x.data : null; }, 120_000);
check("the re-run task still reads the carried-over task's value", again !== null && task(again, "a")?.attempt === 0, task(again, "b")?.logTail?.slice(-120));
await alice.post({ action: "cancel", runId: secondRun });
await finished(secondRun, 60_000);

// ---- 6. tasks queued before servers per task (no target server on the row) still run on the flow's server ----
r = await approve({ ...base, name: "older-rows", tasks: [{ name: "x", command: "echo old row ran" }] }, "Rows from before this release");
const olderId = r.data.flowId;
let proven = false, last = "";
for (let i = 0; i < 4 && !proven; i++) {
  r = await alice.post({ action: "run", flowId: olderId });
  const cleared = sql(`update "BatchTaskRun" set "targetServerId"=null where "runId"='${r.data.runId}' and status='queued' returning id`);
  d = await finished(r.data.runId);
  last = `${cleared ? "cleared" : "already claimed"} → ${d?.run.status}`;
  if (cleared && d?.run.status === "succeeded" && task(d, "x")?.serverId === "srv_e2e") proven = true;
  await sleep(1200);
}
check("a task row without a target server runs on the flow's server", proven, last);

const failed = results.filter((x) => !x.ok).length;
await fs.writeFile(new URL("./results.json", import.meta.url), JSON.stringify({ at: new Date().toISOString(), passed: results.length - failed, failed, results }, null, 2));
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
