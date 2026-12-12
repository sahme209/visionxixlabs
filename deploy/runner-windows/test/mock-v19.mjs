// A stand-in for V19's runner endpoints, for the Windows runner test: hands out the deploys in jobs.json one at a
// time, serves the commit's source, answers cancel for deploys marked so, and records what the runner reported.
//   node mock-v19.mjs <port> <jobs.json> <source.tar.gz> <results.json>
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";

const [port, jobsFile, sourceFile, resultsFile] = process.argv.slice(2);
const queue = JSON.parse(readFileSync(jobsFile, "utf8"));
const CREDENTIAL = "v19hs_windowsrunnertestcredential00000";
const results = { enrolled: false, facts: [], jobs: {} };
const save = () => writeFileSync(resultsFile, JSON.stringify(results, null, 2));

const json = (res, status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
const readBody = (req) => new Promise((resolve) => { let t = ""; req.on("data", (c) => { t += c; }); req.on("end", () => { try { resolve(JSON.parse(t || "{}")); } catch { resolve(null); } }); });

createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  if (url.pathname === "/src/source.tar.gz") { res.writeHead(200, { "Content-Type": "application/gzip" }); res.end(readFileSync(sourceFile)); return; }
  const body = req.method === "POST" ? await readBody(req) : null;
  if (url.pathname === "/api/hosting/agent/enroll") {
    if (body?.token !== "v19he_test_enrollment_token") return json(res, 401, { ok: false, error: "enrollment_invalid" });
    results.enrolled = true; results.facts.push(body.facts); save();
    return json(res, 200, { ok: true, data: { serverId: "srv_windows_test", credential: CREDENTIAL } });
  }
  if (req.headers.authorization !== `Bearer ${CREDENTIAL}`) return json(res, 401, { ok: false, error: "agent_credential_invalid" });
  if (url.pathname === "/api/hosting/agent/report") { results.facts.push(body?.facts); save(); return json(res, 200, { ok: true, data: {} }); }
  if (url.pathname === "/api/hosting/agent/ci/claim") {
    const next = queue.shift();
    if (!next) return json(res, 200, { ok: true, data: { job: null } });
    const { expect: _expect, cancel: _cancel, ...job } = next;
    results.jobs[job.jobId] = { claimedAt: Date.now(), expect: next.expect, cancel: !!next.cancel, log: "", steps: null, done: null, reports: 0 };
    save();
    return json(res, 200, { ok: true, data: { job } });
  }
  if (url.pathname === "/api/hosting/agent/ci/source") {
    if (!results.jobs[url.searchParams.get("job")]) return json(res, 404, { ok: false, error: "job_not_found" });
    return json(res, 200, { ok: true, data: { url: `http://127.0.0.1:${port}/src/source.tar.gz` } });
  }
  if (url.pathname === "/api/hosting/agent/ci/report") {
    const job = results.jobs[body?.jobId];
    if (!job) return json(res, 404, { ok: false, error: "job_not_found" });
    job.reports++;
    job.log += typeof body.log === "string" ? body.log : "";
    if (Array.isArray(body.steps)) job.steps = body.steps;
    if (body.done && !job.done) { job.done = { ...body.done, at: Date.now() }; console.log(`${body.jobId}: ${body.done.status}`); }
    save();
    return json(res, 200, { ok: true, data: { cancel: job.cancel && job.reports >= 2 } });
  }
  return json(res, 404, { ok: false, error: "not_found" });
}).listen(Number(port), "127.0.0.1", () => console.log(`mock V19 on 127.0.0.1:${port}, ${queue.length} deploys`));
