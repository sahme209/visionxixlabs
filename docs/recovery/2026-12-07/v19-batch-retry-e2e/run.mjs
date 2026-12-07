// End-to-end proof of V19 Batch (round 2: retry from failure + Needs you): real Next server + Postgres + the real V19 Hosting agent running tasks in Docker.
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
const ledger = { ...base, name: "nightly-ledger", environmentId: "env_prod", schedule: "0 2 * * *", slaMinutes: 120, env: { REGION: "us" }, tasks: [
  { name: "extract", command: 'echo "extract for $V19_LOGICAL_DATE region $REGION attempt $V19_ATTEMPT"' },
  { name: "transform", command: '[ "$V19_ATTEMPT" -ge 2 ] || { echo "transient failure on attempt $V19_ATTEMPT"; exit 3; }; echo transformed', dependsOn: ["extract"], retries: 2, retryDelaySeconds: 0 },
  { name: "load", command: "echo loaded", dependsOn: ["transform"] },
] };

// Refusals before anything is stored.
let r = await alice.post({ action: "propose", definition: { ...ledger, tasks: [{ name: "a", command: "x", dependsOn: ["b"] }, { name: "b", command: "y", dependsOn: ["a"] }] }, reason: "cycle test" });
check("a dependency loop is refused", !r.ok && r.error === "dependency_cycle");
r = await alice.post({ action: "propose", definition: { ...ledger, env: { DB_PASSWORD: "hunter2" } }, reason: "secret test" });
check("a credential-named env value is refused", !r.ok && r.error === "env_credential_named");

r = await alice.post({ action: "propose", definition: ledger, reason: "Nightly ledger load for finance" });
check("owner proposes a new flow", r.ok, JSON.stringify(r));
const ledgerChange = r.data.changeId, ledgerId = r.data.flowId;
r = await alice.post({ action: "run", flowId: ledgerId });
check("an unapproved flow can't run", !r.ok && r.error === "flow_not_active");
r = await alice.post({ action: "decide", changeId: ledgerChange, decision: "approve" });
check("requester can't approve their own change in a team workspace (cockpit)", !r.ok && r.error === "self_approval_desktop_only", r.error);
r = await bob.post({ action: "decide", changeId: ledgerChange, decision: "approve", note: "Reviewed tasks and schedule" });
check("a second admin approves version 1", r.ok && r.data.version === 1, JSON.stringify(r));

const flaky = { ...base, name: "flaky-report", tasks: [
  { name: "fetch", command: "echo fetched" },
  { name: "render", command: "echo 'render broke' >&2; exit 7", dependsOn: ["fetch"] },
  { name: "email", command: "echo sent", dependsOn: ["render"] },
] };
r = await alice.post({ action: "propose", definition: flaky, reason: "Weekly report" });
await bob.post({ action: "decide", changeId: r.data.changeId, decision: "approve" });
const flakyId = r.data.flowId;
const slow = { ...base, name: "long-export", slaMinutes: 1, tasks: [{ name: "export", command: "echo start; sleep 80; echo done" }] };
r = await alice.post({ action: "propose", definition: slow, reason: "Export with a 1-minute SLA" });
await bob.post({ action: "decide", changeId: r.data.changeId, decision: "approve" });
const slowId = r.data.flowId;
const stuck = { ...base, name: "stuck-job", tasks: [{ name: "wait", command: "echo waiting; sleep 300" }] };
r = await alice.post({ action: "propose", definition: stuck, reason: "Cancel test" });
await bob.post({ action: "decide", changeId: r.data.changeId, decision: "approve" });
const stuckId = r.data.flowId;
const minutely = { ...base, name: "minutely-ping", schedule: "* * * * *", maxActiveRuns: 1, tasks: [{ name: "ping", command: "echo scheduled for $V19_LOGICAL_DATE" }] };
r = await alice.post({ action: "propose", definition: minutely, reason: "Scheduled test" });
const rej = await bob.post({ action: "decide", changeId: r.data.changeId, decision: "reject", note: "Not yet" });
check("an approver can reject a change", rej.ok && rej.data.status === "rejected", JSON.stringify(rej));
r = await alice.post({ action: "propose", flowId: r.data.flowId, definition: minutely, reason: "Scheduled test, second try" });
await bob.post({ action: "decide", changeId: r.data.changeId, decision: "approve" });
const minutelyId = r.data.flowId;

// Runs. The agent container (started by the harness) picks tasks up within ~10 seconds.
const ledgerRun = (await alice.post({ action: "run", flowId: ledgerId })).data.runId;
const flakyRun = (await alice.post({ action: "run", flowId: flakyId })).data.runId;
const slowRun = (await alice.post({ action: "run", flowId: slowId })).data.runId;
check("operators start runs by hand", Boolean(ledgerRun && flakyRun && slowRun));

async function waitRun(runId, done = (s) => !["queued", "running"].includes(s), ms = 240_000) {
  const end = Date.now() + ms;
  for (;;) { const d = await alice.get(`run=${runId}`); if (d.ok && done(d.data.run.status, d.data)) return d.data; if (Date.now() > end) return d.data; await sleep(3000); }
}
let d = await waitRun(ledgerRun);
const t = Object.fromEntries(d.tasks.map((x) => [x.taskName, x]));
check("DAG ran in order and succeeded", d.run.status === "succeeded", d.run.status);
check("transform failed once then succeeded on retry", t.transform?.attempts.length === 2 && t.transform.attempts[0].exitCode === 3 && t.transform.attempts[1].exitCode === 0, JSON.stringify(t.transform?.attempts));
check("task saw its environment (logical date, region, attempt)", /extract for \d{4}-\d\d-\d\dT.* region us attempt 1/.test(t.extract?.logTail ?? ""), (t.extract?.logTail ?? "").slice(-200));
check("order: load started after transform finished", Date.parse(t.load.attempts[0].startedAt) >= Date.parse(t.transform.attempts[1].finishedAt), `${t.transform.attempts[1].finishedAt} → ${t.load.attempts[0].startedAt}`);
check("run sealed with evidence digest naming the approval", /^[0-9a-f]{64}$/.test(d.run.evidenceDigest ?? "") && d.run.evidence?.approvedByUserId === "u_bob" && d.run.evidence?.approvedChangeId === ledgerChange, d.run.evidenceDigest);

d = await waitRun(flakyRun);
const f = Object.fromEntries(d.tasks.map((x) => [x.taskName, x]));
check("a failed task fails the run and blocks downstream", d.run.status === "failed" && f.render.status === "failed" && f.render.exitCode === 7 && f.email.status === "upstream_failed", `${d.run.status} ${f.render.status}/${f.render.exitCode} ${f.email.status}`);

// Retry from failure (round 2). A task that fails until a time a minute from now, so the retry genuinely fixes it.
const fixAt = Math.floor(Date.now() / 1000) + 75;
const fixLater = { ...base, name: "fix-later", tasks: [
  { name: "prep", command: 'echo "prep for $V19_LOGICAL_DATE"' },
  { name: "publish", command: `[ $(date +%s) -ge ${fixAt} ] || { echo "upstream not ready"; exit 4; }; echo "published for $V19_LOGICAL_DATE"`, dependsOn: ["prep"] },
  { name: "notify", command: "echo notified", dependsOn: ["publish"] },
] };
r = await alice.post({ action: "propose", definition: fixLater, reason: "Retry test" });
await bob.post({ action: "decide", changeId: r.data.changeId, decision: "approve" });
const fixId = r.data.flowId;
const fixRun = (await alice.post({ action: "run", flowId: fixId })).data.runId;
d = await waitRun(fixRun);
check("fix-later fails first: publish exits 4, notify blocked", d.run.status === "failed" && d.tasks.find((x) => x.taskName === "publish")?.exitCode === 4, d.run.status);
const firstDate = d.run.logicalDate;
let o = await alice.get();
check("Needs you lists the failure first, with its run", o.data.needsYou?.[0]?.kind === "failed" && o.data.needsYou.some((x) => x.kind === "failed" && x.runId === fixRun), JSON.stringify(o.data.needsYou));
r = await alice.post({ action: "retry", runId: ledgerRun });
check("a succeeded run can't be retried", !r.ok && r.error === "run_not_retryable", r.error);
while (Date.now() / 1000 < fixAt + 2) await sleep(2000);
r = await alice.post({ action: "retry", runId: fixRun });
check("retry re-runs only the failed branch", r.ok && JSON.stringify(r.data.rerun) === '["publish","notify"]' && JSON.stringify(r.data.carried) === '["prep"]', JSON.stringify(r));
const retryRun = r.data?.runId;
r = await alice.post({ action: "retry", runId: fixRun });
check("a run can be retried only once", !r.ok && r.error === "run_already_retried", r.error);
o = await alice.get();
check("Needs you drops the failure as soon as it is retried", !o.data.needsYou?.some((x) => x.runId === fixRun), JSON.stringify(o.data.needsYou));
d = await waitRun(retryRun);
const rt = Object.fromEntries(d.tasks.map((x) => [x.taskName, x]));
check("the retry succeeds on the same approved version", d.run.status === "succeeded" && d.run.trigger === "retry" && d.run.version === 1 && d.run.retryOfRunId === fixRun, `${d.run.status} ${d.run.trigger} v${d.run.version}`);
check("prep was carried over, not run again", rt.prep.status === "succeeded" && rt.prep.attempts.length === 0 && /carried over/.test(rt.prep.logTail ?? ""), JSON.stringify(rt.prep));
check("publish saw the ORIGINAL run's data date", (rt.publish.logTail ?? "").includes(`published for ${firstDate}`), (rt.publish.logTail ?? "").slice(-160));
check("the retry's sealed record names the run it retried", /^[0-9a-f]{64}$/.test(d.run.evidenceDigest ?? "") && d.run.evidence?.retryOfRunId === fixRun, d.run.evidenceDigest);

// Cancel.
const stuckRun = (await alice.post({ action: "run", flowId: stuckId })).data.runId;
await waitRun(stuckRun, (s, x) => x.tasks[0].status === "running", 90_000);
r = await alice.post({ action: "cancel", runId: stuckRun });
d = await waitRun(stuckRun, undefined, 60_000);
check("cancel stops a running container", d.run.status === "cancelled" && d.tasks[0].status === "cancelled", `${d.run.status} ${d.tasks[0].status}`);

// Freeze holds changes and backfills.
r = await alice.post({ action: "start", scope: "production", hours: 1, reason: "Quarter close" }, "/api/control/environments/freeze");
check("owner freezes production", r.ok, JSON.stringify(r).slice(0, 200));
const ledger2 = { ...ledger, tasks: [...ledger.tasks, { name: "reconcile", command: "echo reconciled", dependsOn: ["load"] }] };
r = await alice.post({ action: "propose", flowId: ledgerId, definition: ledger2, reason: "Add reconcile step" });
const change2 = r.data?.changeId;
check("a change can be proposed during a freeze", r.ok);
r = await bob.post({ action: "decide", changeId: change2, decision: "approve" });
check("approving is held by the freeze", !r.ok && r.error === "environment_frozen", r.error);
const now = Date.now();
r = await alice.post({ action: "backfill", flowId: ledgerId, from: new Date(now - 3 * 86400_000).toISOString(), to: new Date(now).toISOString(), reason: "Reload after fix" });
check("backfill is held by the freeze", !r.ok && r.error === "environment_frozen", r.error);
r = await alice.post({ action: "end", reason: "Quarter close", why: "Close finished early, ledger signed off" }, "/api/control/environments/freeze");
check("freeze ended", r.ok, JSON.stringify(r).slice(0, 200));
r = await bob.post({ action: "decide", changeId: change2, decision: "approve" });
check("after the freeze, version 2 is approved", r.ok && r.data.version === 2, JSON.stringify(r));

r = await alice.post({ action: "backfill", flowId: ledgerId, from: new Date(now - 3 * 86400_000).toISOString(), to: new Date(now).toISOString(), reason: "Reload after fix" });
check("backfill creates one run per schedule time", r.ok && r.data.runIds.length === 3, JSON.stringify(r));
const backfillRuns = r.data?.runIds ?? [];
const logical = [];
for (const id of backfillRuns) { const x = await waitRun(id); logical.push([x.run.status, x.run.logicalDate.slice(0, 16), x.run.version, x.tasks.length, /extract for (\S+)/.exec(x.tasks.find((k) => k.taskName === "extract")?.logTail ?? "")?.[1]?.slice(0, 16)]); }
check("backfill runs succeed on version 2, each for its own day", logical.length === 3 && logical.every(([s, ld, v, n, seen]) => s === "succeeded" && v === 2 && n === 4 && seen === ld), JSON.stringify(logical));

// SLA.
const cron = await (await fetch(`${BASE}/api/cron/v19-batch`, { headers: { authorization: "Bearer e2e-cron" } })).json();
d = await alice.get(`run=${slowRun}`);
check("cron sweep marks a run past its SLA", cron.ok && d.data.run.slaMissed === true, JSON.stringify(cron));
await waitRun(slowRun);

// The schedule fires on its own (no one presses Run).
let sched = null;
for (let i = 0; i < 40 && !sched; i++) { const f = await alice.get(`flow=${minutelyId}`); sched = f.data?.runs?.find((x) => x.trigger === "schedule" && x.status === "succeeded") ?? null; if (!sched) await sleep(5000); }
check("a scheduled run starts and succeeds by itself", Boolean(sched), JSON.stringify(sched));
const paused = await alice.post({ action: "pause", flowId: minutelyId });
check("an admin can pause a flow", paused.ok, JSON.stringify(paused));

// Desktop route refuses a non-desktop caller.
const desk = await fetch(`${BASE}/api/desktop/v19-batch`);
check("desktop route requires a desktop session", desk.status === 401);

const audit = await (await import("node:child_process")).execSync(`docker exec v19pg psql -U postgres -d v19e2e -At -c "select kind, count(*) from \\"AuditEvent\\" where \\"subjectKind\\"='batch_flow' group by kind order by kind"`).toString();
check("every decision is in the audit trail", /batch.change_approved\|\d+/.test(audit) && /batch.run_finished\|\d+/.test(audit) && /batch.sla_missed\|1/.test(audit) && /batch.backfill_started\|1/.test(audit) && /batch.run_retried\|1/.test(audit), audit.trim().replace(/\n/g, ", "));

const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
await (await import("node:fs/promises")).writeFile("/tmp/e2e/results.json", JSON.stringify(results, null, 2));
process.exit(failed.length ? 1 : 0);
