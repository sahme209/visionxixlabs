// End-to-end proof of V19 Batch (round 4: missed schedule times): real Next server + Postgres 17 + the real V19 Hosting agent running tasks in Docker. Outages and pauses are simulated by moving nextRunAt / pausedAt into the past in the database.
const BASE = "http://localhost:3303";
const ids = JSON.parse(await (await import("node:fs/promises")).readFile("/tmp/e2e-ids.json", "utf8"));
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`); };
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
    post: async (body, path = "/api/control/batch") => (await fetch(`${BASE}${path}`, { method: "POST", headers: { cookie: cookie(), "content-type": "application/json", origin: BASE }, body: JSON.stringify(body) })).json(),
  };
}

const alice = await signIn("alice@acme.test", "u_alice");
const bob = await signIn("bob@acme.test", "u_bob");
const { execSync } = await import("node:child_process");
const sql = (q) => execSync(`docker exec v19pg psql -U postgres -d v19e2e -At -c ${JSON.stringify(q)}`).toString().trim();
const base = { serverId: "srv_e2e", image: "alpine:3.20" };
async function approve(def, reason, flowId) {
  const r = await alice.post({ action: "propose", flowId, definition: def, reason });
  if (!r.ok) return r;
  const a = await bob.post({ action: "decide", changeId: r.data.changeId, decision: "approve" });
  return a.ok ? { ok: true, data: { flowId: r.data.flowId, changeId: r.data.changeId } } : a;
}
async function waitFor(fn, ms = 120_000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(3000); } }
const HOUR = 3_600_000;
const h0 = new Date(Math.floor(Date.now() / HOUR) * HOUR);
const iso = (d) => d.toISOString();
const flowRow = async (id) => (await alice.get()).data.flows.find((f) => f.id === id);
const needs = async (id) => (await alice.get()).data.needsYou.filter((i) => i.flowId === id);

let r = await alice.post({ action: "propose", definition: { ...base, name: "bad", schedule: "0 * * * *", catchUp: "sometimes", tasks: [{ name: "x", command: "echo" }] }, reason: "Bad catch-up" });
check("an unknown catch-up rule is refused", !r.ok && r.error === "catch_up_invalid", r.error);

// 1. Outage, default rule: only the newest missed time runs, the rest are listed.
const latestDef = { ...base, name: "hourly-latest", schedule: "0 * * * *", slaMinutes: 120, tasks: [{ name: "load", command: 'echo "hourly for $V19_LOGICAL_DATE"' }] };
r = await approve(latestDef, "Hourly load");
const latestId = r.data.flowId;
sql(`update "BatchFlow" set "nextRunAt"='${iso(new Date(h0 - 5 * HOUR))}' where id='${latestId}'`);
const first = await waitFor(async () => { const rows = sql(`select "logicalDate" from "BatchRun" where "flowId"='${latestId}' and trigger='schedule'`); return rows ? rows : null; }, 60_000);
check("after a 5-hour outage only the newest schedule time runs", first !== null && first.split("\n").length === 1 && new Date(first.replace(" ", "T") + "Z").getTime() === h0.getTime(), first);
let row = await flowRow(latestId);
check("the 5 older times are kept as missed, oldest to newest", row?.missed?.count === 5 && new Date(row.missed.from).getTime() === h0 - 5 * HOUR && new Date(row.missed.to).getTime() === h0 - HOUR, JSON.stringify(row?.missed));
let items = await needs(latestId);
check("Needs you lists the missed times", items.some((i) => i.kind === "missed_runs" && i.missed?.count === 5), JSON.stringify(items));
check("the outage is in the audit log", Number(sql(`select count(*) from "AuditEvent" where kind='batch.schedule_missed' and "subjectId"='${latestId}'`)) === 1);

// Run them: 5 backfill runs, no SLA; they really run on the server.
r = await bob.post({ action: "missed", flowId: latestId, decision: "run" });
check("Run them queues the 5 missed times as backfill runs", r.ok && r.data.runIds.length === 5 && r.data.left === 0, JSON.stringify(r).slice(0, 200));
check("missed-time runs carry no SLA", sql(`select count(*) from "BatchRun" where "flowId"='${latestId}' and trigger='backfill' and "slaDueAt" is null`) === "5");
row = await flowRow(latestId);
check("the missed window is cleared after Run them", row?.missed === null && !(await needs(latestId)).some((i) => i.kind === "missed_runs"), JSON.stringify(row?.missed));
const oldestRun = sql(`select id from "BatchRun" where "flowId"='${latestId}' and trigger='backfill' order by "logicalDate" asc limit 1`);
const done = await waitFor(async () => { const d = await alice.get(`run=${oldestRun}`); return d.ok && d.data.run.status === "succeeded" ? d.data : null; }, 180_000);
check("the oldest missed time runs on the server with its own date", done !== null && done.tasks[0].logTail.includes(`hourly for ${iso(new Date(h0 - 5 * HOUR))}`), done?.tasks?.[0]?.logTail?.slice(0, 120));
r = await bob.post({ action: "missed", flowId: latestId, decision: "run" });
check("deciding twice is refused", !r.ok && r.error === "no_missed_runs", r.error);

// 2. Outage with catch-up: up to 24 newest times run, oldest first, SLA only on the newest.
const allDef = { ...base, name: "hourly-all", schedule: "0 * * * *", slaMinutes: 120, catchUp: "all", tasks: [{ name: "load", command: "echo all" }] };
r = await approve(allDef, "Hourly, catch up");
const allId = r.data.flowId;
const ovAll = await alice.get();
check("the approved definition keeps the catch-up rule", ovAll.data.flows.find((f) => f.id === allId)?.definition?.catchUp === "all");
sql(`update "BatchFlow" set "nextRunAt"='${iso(new Date(h0 - 3 * HOUR))}' where id='${allId}'`);
const all = await waitFor(async () => { const rows = sql(`select "logicalDate", ("slaDueAt" is not null) from "BatchRun" where "flowId"='${allId}' and trigger='schedule' order by "logicalDate"`); return rows.split("\n").filter(Boolean).length === 4 ? rows : null; }, 60_000);
check("catch-up runs each of the 4 due times", all !== null, all ?? "");
check("only the newest catch-up run keeps its SLA", all?.split("\n").map((l) => l.split("|")[1]).join(",") === "f,f,f,t", all ?? "");
row = await flowRow(allId);
check("nothing is listed as missed when every time ran", row?.missed === null, JSON.stringify(row?.missed));

// 3. Pause: skipped times never run by themselves; resuming lists them; Leave them drops them (audited).
const minuteDef = { ...base, name: "every-minute", schedule: "* * * * *", catchUp: "all", tasks: [{ name: "tick", command: "echo tick" }] };
r = await approve(minuteDef, "Every minute");
const minuteId = r.data.flowId;
r = await alice.post({ action: "pause", flowId: minuteId });
check("paused", r.ok && r.data.status === "paused", JSON.stringify(r));
const pausedAt = new Date(Date.now() - 10 * 60_000);
sql(`update "BatchFlow" set "pausedAt"='${iso(pausedAt)}' where id='${minuteId}'`);
const before = Number(sql(`select count(*) from "BatchRun" where "flowId"='${minuteId}'`));
r = await alice.post({ action: "resume", flowId: minuteId });
row = await flowRow(minuteId);
check("resuming lists the ~10 minutes skipped while paused", r.ok && row?.missed && row.missed.count >= 9 && row.missed.count <= 11, JSON.stringify(row?.missed));
check("skipped times did not run by themselves (even with catch-up on)", Number(sql(`select count(*) from "BatchRun" where "flowId"='${minuteId}' and "logicalDate" <= '${iso(new Date(Date.now() - 60_000))}'`)) === before, "");
items = await needs(minuteId);
check("Needs you lists them for the resumed flow", items.some((i) => i.kind === "missed_runs"), JSON.stringify(items).slice(0, 200));
r = await bob.post({ action: "missed", flowId: minuteId, decision: "leave" });
check("Leave them clears the list", r.ok && (await flowRow(minuteId))?.missed === null, JSON.stringify(r));
check("Leave them is audited with the count", sql(`select count(*) from "AuditEvent" where kind='batch.missed_runs_left' and "subjectId"='${minuteId}'`) === "1");
check("resume names the skipped times in the audit log", /skipped while paused/.test(sql(`select summary from "AuditEvent" where kind='batch.flow_resumed' and "subjectId"='${minuteId}'`)));
await alice.post({ action: "pause", flowId: minuteId });

// 4. Changing the rule is reviewed like any change.
r = await alice.post({ action: "propose", flowId: latestId, definition: { ...latestDef, catchUp: "all" }, reason: "Catch up missed hours" });
const pend = (await alice.get()).data.pendingChanges.find((c) => c.id === r.data?.changeId);
check("the reviewer sees the catch-up change in words", pend?.summary?.some((l) => l.kind === "catch_up" && /run only the latest → run each \(up to 24\)/.test(l.detail)), JSON.stringify(pend?.summary));

for (const id of [latestId, allId]) await alice.post({ action: "pause", flowId: id });
const passed = results.filter((x) => x.ok).length;
console.log(`\n${passed}/${results.length} passed`);
await (await import("node:fs/promises")).writeFile(new URL("./results.json", import.meta.url), JSON.stringify(results, null, 2));
