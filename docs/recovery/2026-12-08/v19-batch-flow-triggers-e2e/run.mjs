// End-to-end proof of V19 Batch (round 3: flows that run after other flows): real Next server + Postgres + the real V19 Hosting agent running tasks in Docker.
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
const ov = await alice.get();
check("signed in as owner and read Run on V19", ov.ok && ov.data.servers[0]?.name === "batch-box", JSON.stringify(ov).slice(0, 200));


const base = { serverId: "srv_e2e", image: "alpine:3.20" };
async function waitRun(runId, done = (s) => !["queued", "running"].includes(s), ms = 180_000) {
  const end = Date.now() + ms;
  for (;;) { const d = await alice.get(`run=${runId}`); if (d.ok && done(d.data.run.status, d.data)) return d.data; if (Date.now() > end) return d.data; await sleep(3000); }
}
async function approve(def, reason, flowId) {
  const r = await alice.post({ action: "propose", flowId, definition: def, reason });
  if (!r.ok) return r;
  const a = await bob.post({ action: "decide", changeId: r.data.changeId, decision: "approve" });
  return a.ok ? { ok: true, data: { flowId: r.data.flowId } } : a;
}
const runsOf = async (flowId) => (await alice.get(`flow=${flowId}`)).data.runs;
async function waitFor(fn, ms = 120_000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(3000); } }

const ledgerDef = { ...base, name: "ledger-up", schedule: "0 2 * * *", tasks: [{ name: "load", command: 'echo "ledger for $V19_LOGICAL_DATE"' }] };
const fxDef = { ...base, name: "fx-up", schedule: "0 2 * * *", tasks: [{ name: "rates", command: 'echo "fx for $V19_LOGICAL_DATE"' }] };
let r = await approve(ledgerDef, "Ledger");
const ledgerId = r.data.flowId;
r = await approve(fxDef, "FX rates");
const fxId = r.data.flowId;

r = await alice.post({ action: "propose", definition: { ...base, name: "report", after: ["nope"], tasks: [{ name: "x", command: "echo" }] }, reason: "Unknown upstream" });
check("runs after an unknown flow is refused", !r.ok && r.error === "after_unknown_flow", r.error);
r = await alice.post({ action: "propose", definition: { ...base, name: "report", after: ["report"], tasks: [{ name: "x", command: "echo" }] }, reason: "Self" });
check("a flow can't run after itself", !r.ok && r.error === "after_self", r.error);

const reportDef = { ...base, name: "report", after: ["ledger-up", "fx-up"], tasks: [{ name: "build", command: 'echo "report for $V19_LOGICAL_DATE"' }] };
r = await alice.post({ action: "propose", definition: reportDef, reason: "Daily report after ledger and FX" });
const reportChange = r.data?.changeId, reportId = r.data?.flowId;
const ov2 = await alice.get();
const pending = ov2.data.pendingChanges.find((c) => c.id === reportChange);
check("the reviewer sees what the flow runs after", /runs after fx-up, ledger-up/.test(pending?.summary?.[0]?.detail ?? ""), pending?.summary?.[0]?.detail);
r = await bob.post({ action: "decide", changeId: reportChange, decision: "approve" });
check("report (runs after ledger-up and fx-up) is approved", r.ok, JSON.stringify(r));
r = await approve({ ...base, name: "archive", after: ["ledger-up"], tasks: [{ name: "store", command: 'echo "archived $V19_LOGICAL_DATE"' }] }, "Archive after ledger");
const archiveId = r.data.flowId;

r = await alice.post({ action: "propose", flowId: ledgerId, definition: { ...ledgerDef, after: ["report"] }, reason: "Loop test" });
check("a loop between flows is refused", !r.ok && r.error === "flow_trigger_cycle" && /ledger-up/.test(r.detail ?? ""), `${r.error} ${r.detail}`);
r = await alice.post({ action: "propose", flowId: ledgerId, definition: { ...ledgerDef, name: "ledger-renamed" }, reason: "Rename test" });
check("a flow others run after can't be renamed", !r.ok && r.error === "flow_name_used_by_trigger" && /archive/.test(r.detail ?? ""), `${r.error} ${r.detail}`);

// One upstream: a run of ledger-up by hand starts archive for the same date.
const l1 = (await alice.post({ action: "run", flowId: ledgerId })).data.runId;
const l1d = await waitRun(l1);
const arch = await waitFor(async () => (await runsOf(archiveId)).find((x) => x.trigger === "upstream" && x.logicalDate === l1d.run.logicalDate && x.status === "succeeded"));
check("archive starts by itself after ledger-up succeeds, for the same date", Boolean(arch), JSON.stringify(arch));
const archD = arch ? await alice.get(`run=${arch.id}`) : null;
check("archive's task saw the upstream's date and its record names the upstream run", (archD?.data.tasks[0].logTail ?? "").includes(`archived ${l1d.run.logicalDate}`) && archD?.data.run.evidence?.triggeredByRunId === l1, (archD?.data.tasks[0].logTail ?? "").slice(-120));
await sleep(12_000);
check("report does not start while fx-up hasn't succeeded for that date", !(await runsOf(reportId)).length);

// Two upstreams for the same day (backfill both): report starts once, after the second.
const now = Date.now(), from = new Date(now - 86400_000 * 1.2).toISOString(), to = new Date(now - 86400_000 * 0.2).toISOString();
r = await alice.post({ action: "backfill", flowId: ledgerId, from, to, reason: "Reload one day" });
const ldId = r.data?.runIds?.[0];
const ld = await waitRun(ldId);
await sleep(8_000);
check("with only ledger-up done for the day, report still waits", !(await runsOf(reportId)).length);
r = await alice.post({ action: "backfill", flowId: fxId, from, to, reason: "Reload one day" });
const fd = await waitRun(r.data?.runIds?.[0]);
check("both upstreams succeeded for the same day", ld.run.status === "succeeded" && fd.run.status === "succeeded" && ld.run.logicalDate === fd.run.logicalDate, `${ld.run.logicalDate} ${fd.run.logicalDate}`);
const rep = await waitFor(async () => (await runsOf(reportId)).find((x) => x.status === "succeeded"));
const repD = rep ? await alice.get(`run=${rep.id}`) : null;
check("report starts once both succeeded, for that day", rep?.trigger === "upstream" && rep.logicalDate === ld.run.logicalDate && (repD?.data.tasks[0].logTail ?? "").includes(`report for ${ld.run.logicalDate}`) && repD?.data.run.evidence?.triggeredByRunId === fd.run.id, JSON.stringify(rep));
await sleep(6_000);
check("only one report run for that day", (await runsOf(reportId)).filter((x) => x.logicalDate === ld.run.logicalDate).length === 1);

// A paused downstream flow is not started.
await alice.post({ action: "pause", flowId: archiveId });
const before = (await runsOf(archiveId)).length;
const l2 = (await alice.post({ action: "run", flowId: ledgerId })).data.runId;
await waitRun(l2); await sleep(8_000);
check("a paused downstream flow doesn't start", (await runsOf(archiveId)).length === before);

const audit = (await import("node:child_process")).execSync(`docker exec v19pg psql -U postgres -d v19e2e -At -c "select kind, count(*) from \\"AuditEvent\\" where \\"subjectKind\\"='batch_flow' and kind='batch.run_triggered' group by kind"`).toString();
check("each start after an upstream is in the audit trail", /batch.run_triggered\|(\d+)/.test(audit) && Number(/\|(\d+)/.exec(audit)[1]) >= 3, audit.trim());

const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
await (await import("node:fs/promises")).writeFile("/tmp/e2e/results.json", JSON.stringify(results, null, 2));
process.exit(failed.length ? 1 : 0);
