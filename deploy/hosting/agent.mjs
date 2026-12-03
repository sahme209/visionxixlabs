#!/usr/bin/env node
// V19 Hosting agent (working name "Homeport"). Runs on a rented cloud server, in a container, next to Caddy.
//
// It PULLS from V19 what should run and reports back. V19 never logs in to this server: there is no inbound
// SSH and V19 holds no key for it. The agent's own credential is stored in /data/credential (mode 600).
//
// For each slot V19 returns { current, next }. A "next" rollout is applied like this:
//   [build: download the exact commit's source from V19 -> docker build from the repository's Dockerfile]
//   or pull image@sha256 -> start a new container beside the old one -> wait for its health path ->
//   point Caddy's HTTPS routes at it -> stop the old container -> report healthy.
// If the build or health check fails, the new container is removed, the old one keeps serving, and the last
// log lines are reported (V19 removes secret-looking values again before storing them).
//
// While a rollout runs, its build output and steps stream to V19 every second. While someone watches an app's
// logs in V19, its output streams too. Every minute the agent reports CPU, memory and disk (server and per app);
// every 5 minutes it checks each routed domain's HTTPS certificate. Pull-request previews V19 lists under
// "remove" are stopped and deleted.
//
// Zero dependencies: Node's own http client talks to the Docker Engine API over /var/run/docker.sock.
import http from "node:http";
import tls from "node:tls";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const VERSION = "0.2.0";
const V19_URL = (process.env.V19_URL || "https://visionxixlabs.com").replace(/\/+$/, "");
const DATA = process.env.V19_HOSTING_DATA || "/data";
const NETWORK = "v19-hosting";
const CADDY = "v19-hosting-caddy";
const DOCKER_SOCKET = "/var/run/docker.sock";
const HEALTH_TIMEOUT_MS = 180_000;
const BUILD_TIMEOUT_MS = 30 * 60_000;
const SLOT_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const IMAGE_RE = /^[a-z0-9][a-z0-9._\/:-]{0,254}@sha256:[0-9a-f]{64}$/;
const IMAGE_ID_RE = /^sha256:[0-9a-f]{64}$/;
const TAG_RE = /^v19-build\/[a-z0-9][a-z0-9-]{0,47}:[0-9a-f]{12}$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

const log = (...args) => console.log(new Date().toISOString(), ...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function docker(method, apiPath, body, { headers = {}, raw = false, timeoutMs = 600_000, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const isBuffer = Buffer.isBuffer(body);
    const payload = body === undefined ? undefined : isBuffer || typeof body === "string" ? body : JSON.stringify(body);
    const req = http.request({ socketPath: DOCKER_SOCKET, path: `/v1.43${apiPath}`, method, timeout: timeoutMs, headers: { ...(payload ? { "Content-Type": isBuffer ? "application/x-tar" : "application/json", "Content-Length": Buffer.byteLength(payload) } : {}), ...headers } }, (res) => {
      const chunks = [];
      let pending = "";
      res.on("data", (c) => {
        chunks.push(c);
        if (onLine) {
          pending += c.toString("utf8");
          const lines = pending.split("\n");
          pending = lines.pop() ?? "";
          for (const line of lines) if (line.trim()) onLine(line);
        }
      });
      res.on("end", () => {
        if (onLine && pending.trim()) onLine(pending);
        const buf = Buffer.concat(chunks);
        if (raw) return resolve({ status: res.statusCode, body: buf });
        const text = buf.toString("utf8");
        let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* stream or text */ }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on("timeout", () => req.destroy(new Error("docker_timeout")));
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function v19(method, apiPath, body, credential, { raw = false, timeoutMs = 30_000 } = {}) {
  const res = await fetch(`${V19_URL}${apiPath}`, {
    method,
    headers: { ...(raw ? {} : { "Content-Type": "application/json" }), "User-Agent": `v19-hosting-agent/${VERSION}`, ...(credential ? { Authorization: `Bearer ${credential}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (raw) {
    if (!res.ok) { const j = await res.json().catch(() => null); throw new Error(`v19 ${apiPath.split("?")[0]} ${res.status} ${j?.error ?? ""}`.trim()); }
    return Buffer.from(await res.arrayBuffer());
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) throw new Error(`v19 ${apiPath.split("?")[0]} ${res.status} ${json?.error ?? ""}`.trim());
  return json.data;
}

// ---------- facts and metrics ----------

function cpuTimes() {
  try {
    const line = fs.readFileSync("/proc/stat", "utf8").split("\n").find((l) => l.startsWith("cpu "));
    const n = line.trim().split(/\s+/).slice(1).map(Number);
    const idle = n[3] + (n[4] || 0);
    return { idle, total: n.reduce((a, b) => a + b, 0) };
  } catch { return null; }
}
function memory() {
  try {
    const text = fs.readFileSync("/proc/meminfo", "utf8");
    const kb = (k) => Number((text.match(new RegExp(`^${k}:\\s+(\\d+)`, "m")) || [])[1] || 0);
    return { totalMb: Math.round(kb("MemTotal") / 1024), usedMb: Math.round((kb("MemTotal") - kb("MemAvailable")) / 1024) };
  } catch { return { totalMb: Math.round(os.totalmem() / 1048576), usedMb: Math.round((os.totalmem() - os.freemem()) / 1048576) }; }
}
function disk() {
  try { const s = fs.statfsSync(DATA); return { totalMb: Math.round((s.blocks * s.bsize) / 1048576), usedMb: Math.round(((s.blocks - s.bfree) * s.bsize) / 1048576), freeMb: Math.round((s.bavail * s.bsize) / 1048576) }; }
  catch { return null; }
}

async function facts() {
  const info = await docker("GET", "/info").catch(() => null);
  const d = disk();
  const arch = { aarch64: "arm64", x86_64: "amd64" }[info?.json?.Architecture] ?? info?.json?.Architecture;
  return {
    architecture: typeof arch === "string" ? arch.toLowerCase() : undefined,
    os: typeof info?.json?.OperatingSystem === "string" ? info.json.OperatingSystem.slice(0, 80) : undefined,
    dockerVersion: info?.json?.ServerVersion,
    agentVersion: VERSION,
    publicIp: process.env.V19_PUBLIC_IP || undefined,
    memoryMb: info?.json?.MemTotal ? Math.round(info.json.MemTotal / 1048576) : undefined,
    diskFreeMb: d?.freeMb,
    uptimeSeconds: Math.round(os.uptime()),
  };
}

let lastCpu = cpuTimes();
async function metrics() {
  const now = cpuTimes();
  const cpuPercent = now && lastCpu && now.total > lastCpu.total ? (1 - (now.idle - lastCpu.idle) / (now.total - lastCpu.total)) * 100 : 0;
  lastCpu = now;
  const mem = memory(); const d = disk() || { totalMb: 0, usedMb: 0 };
  const apps = [];
  for (const [slot, r] of running) {
    const s = await docker("GET", `/containers/${r.container}/stats?stream=false`, undefined, { timeoutMs: 10_000 }).catch(() => null);
    const j = s?.json;
    if (!j?.cpu_stats) continue;
    const cpuDelta = (j.cpu_stats.cpu_usage?.total_usage ?? 0) - (j.precpu_stats?.cpu_usage?.total_usage ?? 0);
    const sysDelta = (j.cpu_stats.system_cpu_usage ?? 0) - (j.precpu_stats?.system_cpu_usage ?? 0);
    const cpus = j.cpu_stats.online_cpus || 1;
    const usage = (j.memory_stats?.usage ?? 0) - (j.memory_stats?.stats?.inactive_file ?? j.memory_stats?.stats?.cache ?? 0);
    apps.push({ slot, cpuPercent: sysDelta > 0 && cpuDelta > 0 ? (cpuDelta / sysDelta) * cpus * 100 : 0, memoryMb: Math.max(0, usage) / 1048576 });
  }
  return { cpuPercent: Math.max(0, Math.min(100, cpuPercent)), memoryUsedMb: mem.usedMb, memoryTotalMb: mem.totalMb, diskUsedMb: d.usedMb, diskTotalMb: d.totalMb, apps };
}

// ---------- credential ----------

async function credential() {
  const file = path.join(DATA, "credential");
  if (fs.existsSync(file)) return fs.readFileSync(file, "utf8").trim();
  const token = process.env.V19_ENROLLMENT_TOKEN || "";
  if (!token) throw new Error("No credential yet and no V19_ENROLLMENT_TOKEN. Create a server in V19 → Hosting and run the install command again.");
  const data = await v19("POST", "/api/hosting/agent/enroll", { token, facts: await facts() });
  fs.writeFileSync(file, data.credential, { mode: 0o600 });
  log(`enrolled as server ${data.serverId}`);
  return data.credential;
}

// ---------- log streaming to V19 ----------

const logBuffer = []; // { rolloutId, stream, line }
function emit(rolloutId, stream, line) {
  for (const l of String(line).replace(/\r/g, "").split("\n")) if (l.trim()) logBuffer.push({ rolloutId, stream, line: l.slice(0, 2000) });
  if (logBuffer.length > 5000) logBuffer.splice(0, logBuffer.length - 5000);
}
function takeLogs() {
  const take = logBuffer.splice(0, 400);
  const groups = new Map();
  for (const e of take) {
    const key = `${e.rolloutId}|${e.stream}`;
    if (!groups.has(key)) groups.set(key, { rolloutId: e.rolloutId, stream: e.stream, lines: [] });
    groups.get(key).lines.push(e.line);
  }
  return [...groups.values()];
}

let CRED = "";
async function report(rollouts = [], extra = {}) {
  const logs = takeLogs();
  if (!rollouts.length && !logs.length && !Object.keys(extra).length) return;
  await v19("POST", "/api/hosting/agent/report", { rollouts, ...(logs.length ? { logs } : {}), ...extra }, CRED).catch((e) => log(`report failed: ${e.message}`));
}
setInterval(() => { if (CRED && logBuffer.length) report().catch(() => undefined); }, 1000).unref();

// ---------- images, builds, containers ----------

function registryAuth(image) {
  // Optional, for private images: /data/registry-auth.json = [{ "serveraddress": "ghcr.io", "username": "...", "password": "<read-only token>" }]
  try {
    const list = JSON.parse(fs.readFileSync(path.join(DATA, "registry-auth.json"), "utf8"));
    const host = image.split("/")[0];
    const entry = (Array.isArray(list) ? list : []).find((e) => e && e.serveraddress === host);
    return entry ? { "X-Registry-Auth": Buffer.from(JSON.stringify(entry)).toString("base64url") } : {};
  } catch { return {}; }
}

async function pull(image, rolloutId) {
  if (IMAGE_ID_RE.test(image)) {
    // A local image this server built earlier (rollback or promotion): it must still be here.
    const found = await docker("GET", `/images/${image}/json`).catch(() => null);
    if (found?.status !== 200) throw new Error("the image this server built for that deploy is no longer on the server; deploy the commit again to rebuild it");
    if (rolloutId) emit(rolloutId, "deploy", `Using image ${image.slice(0, 19)} built earlier on this server (no rebuild)`);
    return;
  }
  if (rolloutId) emit(rolloutId, "deploy", `Pulling ${image}`);
  const res = await docker("POST", `/images/create?fromImage=${encodeURIComponent(image)}`, undefined, { headers: registryAuth(image), timeoutMs: 900_000 });
  const failure = String(res.text || "").split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((m) => m && m.error);
  if (res.status !== 200 || failure) throw new Error(`pull failed: ${failure?.error ?? `status ${res.status}`}`.slice(0, 280));
}

async function build(rollout) {
  const { tag, dockerfile, sourcePath } = rollout.build;
  emit(rollout.rolloutId, "build", `Downloading source of commit ${rollout.commitSha.slice(0, 12)} from V19`);
  const tar = await v19("GET", sourcePath, undefined, CRED, { raw: true, timeoutMs: 120_000 });
  emit(rollout.rolloutId, "build", `Building with ${dockerfile} (${Math.max(1, Math.round(tar.length / 1024))} KB of source)`);
  let imageId = null; let error = null;
  const query = `t=${encodeURIComponent(tag)}&dockerfile=${encodeURIComponent(dockerfile)}&rm=1&forcerm=1&labels=${encodeURIComponent(JSON.stringify({ "v19.hosting.commit": rollout.commitSha }))}`;
  const res = await docker("POST", `/build?${query}`, tar, { timeoutMs: BUILD_TIMEOUT_MS, onLine: (line) => {
    let m = null; try { m = JSON.parse(line); } catch { emit(rollout.rolloutId, "build", line); return; }
    if (m.stream) emit(rollout.rolloutId, "build", m.stream);
    if (m.status) emit(rollout.rolloutId, "build", `${m.status}${m.progress ? ` ${m.progress}` : ""}`);
    if (m.aux?.ID) imageId = m.aux.ID;
    if (m.error) { error = m.error; emit(rollout.rolloutId, "build", `ERROR: ${m.error}`); }
  } });
  if (res.status !== 200 || error) throw new Error(`build failed: ${error ?? `status ${res.status}`}`.slice(0, 280));
  if (!imageId) { const inspect = await docker("GET", `/images/${encodeURIComponent(tag)}/json`); imageId = inspect.json?.Id; }
  if (!IMAGE_ID_RE.test(String(imageId))) throw new Error("build finished without an image");
  emit(rollout.rolloutId, "build", `Built image ${imageId.slice(0, 19)}`);
  return imageId;
}

function slotEnv(slot) {
  // Extra settings kept on the server only: /data/env/<slot>.env (KEY=VALUE lines).
  try {
    return fs.readFileSync(path.join(DATA, "env", `${slot}.env`), "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && /^[A-Za-z_][A-Za-z0-9_]*=/.test(l));
  } catch { return []; }
}

const containerName = (slot, rolloutId) => `v19-${slot}-${rolloutId.slice(-10).toLowerCase().replace(/[^a-z0-9]/g, "x")}`;

async function slotContainers(slot) {
  const filters = encodeURIComponent(JSON.stringify({ label: [`v19.hosting.slot=${slot}`] }));
  const res = await docker("GET", `/containers/json?all=1&filters=${filters}`);
  return Array.isArray(res.json) ? res.json : [];
}

async function removeContainer(idOrName) {
  await docker("POST", `/containers/${encodeURIComponent(idOrName)}/stop?t=20`).catch(() => null);
  await docker("DELETE", `/containers/${encodeURIComponent(idOrName)}?force=1`).catch(() => null);
}

async function startContainer(slot, rollout, image) {
  const name = containerName(slot, rollout.rolloutId);
  await removeContainer(name);
  const pairs = [...rollout.config, ...(rollout.secrets || [])].filter((p) => Array.isArray(p) && ENV_KEY_RE.test(p[0]));
  const env = [...pairs.map(([k, v]) => `${k}=${v}`), ...slotEnv(slot), `PORT=${rollout.port}`];
  const created = await docker("POST", `/containers/create?name=${name}`, {
    Image: image,
    Env: env,
    Labels: { "v19.hosting.slot": slot, "v19.hosting.rollout": rollout.rolloutId, "v19.hosting.commit": rollout.commitSha, "v19.hosting.kind": rollout.kind || "release" },
    HostConfig: { NetworkMode: NETWORK, RestartPolicy: { Name: "unless-stopped" }, LogConfig: { Type: "json-file", Config: { "max-size": "10m", "max-file": "3" } } },
  });
  if (created.status !== 201) throw new Error(`create failed: ${created.json?.message ?? created.status}`.slice(0, 280));
  const started = await docker("POST", `/containers/${created.json.Id}/start`);
  if (started.status !== 204 && started.status !== 304) throw new Error(`start failed: ${started.json?.message ?? started.status}`.slice(0, 280));
  return name;
}

async function healthy(name, rollout) {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  let last = "no answer", tries = 0, answeringBadSince = null;
  while (Date.now() < deadline) {
    const state = await docker("GET", `/containers/${name}/json`).catch(() => null);
    if (state?.json?.State && !state.json.State.Running && state.json.State.Status === "exited") return { ok: false, reason: `the app exited (code ${state.json.State.ExitCode})` };
    try {
      const res = await fetch(`http://${name}:${rollout.port}${rollout.healthPath}`, { signal: AbortSignal.timeout(5000), redirect: "manual" });
      if (res.status < 400) return { ok: true, status: res.status };
      last = `health path answered ${res.status}`;
      // An app that is up but keeps answering with an error for 30 seconds won't recover by waiting longer.
      answeringBadSince ??= Date.now();
      if (Date.now() - answeringBadSince >= 30_000) return { ok: false, reason: `${last} for 30 seconds` };
    } catch { last = "health path did not answer"; answeringBadSince = null; }
    if (++tries % 5 === 0) emit(rollout.rolloutId, "deploy", `Still waiting: ${last} (${Math.round((deadline - Date.now()) / 1000)}s left; the current version keeps serving)`);
    await sleep(2000);
  }
  return { ok: false, reason: `${last} within ${HEALTH_TIMEOUT_MS / 1000} seconds` };
}

function demux(buf) {
  // Docker multiplexes stdout/stderr with an 8-byte header per frame when the container has no TTY.
  const out = [];
  for (let i = 0; i + 8 <= buf.length;) {
    const size = buf.readUInt32BE(i + 4);
    if (buf[i] > 2 || i + 8 + size > buf.length) { out.push(buf.subarray(i).toString("utf8")); break; }
    out.push(buf.subarray(i + 8, i + 8 + size).toString("utf8")); i += 8 + size;
  }
  return out.join("");
}

async function logTail(name) {
  const res = await docker("GET", `/containers/${name}/logs?stdout=1&stderr=1&tail=200`, undefined, { raw: true }).catch(() => null);
  return res ? demux(res.body).slice(-16000) : "";
}

// ---------- routing and HTTPS ----------

const running = new Map(); // slot -> { container, port, domains, rolloutId }
let lastCaddyfile = "";
let lastTlsCheck = 0;
let routeLock = Promise.resolve();
function routeCaddy() {
  const next = routeLock.then(async () => {
    const email = process.env.V19_ACME_EMAIL ? `\n  email ${process.env.V19_ACME_EMAIL}` : "";
    // Local test servers only: certificates from Caddy's own authority instead of Let's Encrypt.
    const local = process.env.V19_HOSTING_TLS === "internal" ? "\n  local_certs" : "";
    const blocks = [...running.values()].filter((r) => r.domains.length).sort((a, b) => a.container.localeCompare(b.container)).map((r) => `${r.domains.join(", ")} {\n  encode zstd gzip\n  reverse_proxy ${r.container}:${r.port}\n}`);
    const caddyfile = `{\n  admin 0.0.0.0:2019 {\n    origins ${CADDY}:2019\n  }${email}${local}\n}\n\n${blocks.join("\n\n")}\n`;
    if (caddyfile === lastCaddyfile) return;
    const res = await fetch(`http://${CADDY}:2019/load`, { method: "POST", headers: { "Content-Type": "text/caddyfile", Origin: `http://${CADDY}:2019` }, body: caddyfile, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`caddy reload failed: ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
    fs.writeFileSync(path.join(DATA, "Caddyfile"), caddyfile);
    lastCaddyfile = caddyfile;
    lastTlsCheck = Date.now() - 4 * 60_000; // check certificates again about a minute after routes change
    log(`routes updated (${blocks.length} site${blocks.length === 1 ? "" : "s"})`);
  });
  routeLock = next.catch(() => undefined);
  return next;
}

// With V19_HOSTING_TLS=internal (local tests), Caddy issues certificates from its own local authority; trust that
// root as well, so the check still verifies the chain instead of skipping verification.
function trustedRoots() {
  if (process.env.V19_HOSTING_TLS !== "internal") return undefined;
  try { return [...tls.rootCertificates, fs.readFileSync(path.join(DATA, "caddy-data", "caddy", "pki", "authorities", "local", "root.crt"), "utf8")]; }
  catch { return undefined; }
}

function checkTls(domain) {
  return new Promise((resolve) => {
    const socket = tls.connect({ host: CADDY, port: 443, servername: domain, rejectUnauthorized: false, timeout: 8000, ca: trustedRoots() }, () => {
      const cert = socket.getPeerCertificate();
      const validTo = cert?.valid_to ? new Date(cert.valid_to) : null;
      const ok = socket.authorized && validTo && validTo.getTime() > Date.now();
      resolve({ domain, ok: Boolean(ok), issuer: cert?.issuer?.O || cert?.issuer?.CN || undefined, validTo: validTo ? validTo.toISOString() : undefined, ...(ok ? {} : { error: String(socket.authorizationError || "no valid certificate yet") }) });
      socket.end();
    });
    socket.on("timeout", () => { socket.destroy(); resolve({ domain, ok: false, error: "no answer on port 443" }); });
    socket.on("error", (e) => resolve({ domain, ok: false, error: e.code || e.message }));
  });
}

// ---------- applying rollouts ----------

function valid(slot, r) {
  return r && SLOT_RE.test(slot) && (IMAGE_RE.test(r.image) || IMAGE_ID_RE.test(r.image) || (r.build && TAG_RE.test(r.build.tag) && /^\/api\/hosting\/agent\/source\?rollout=[A-Za-z0-9_-]+$/.test(r.build.sourcePath)))
    && Number.isInteger(r.port) && r.port > 0 && r.port < 65536 && /^\/[A-Za-z0-9._~\/-]*$/.test(r.healthPath) && Array.isArray(r.config) && Array.isArray(r.domains);
}

const inflight = new Map(); // slot -> rolloutId

async function apply(slot, next) {
  const id = next.rolloutId;
  const fail = async (reason, tail) => { emit(id, "deploy", `Failed: ${reason}. The previous version keeps serving.`); log(`${slot}: failed (${reason})`); await report([{ rolloutId: id, status: "failed", reason, ...(tail ? { logTail: tail } : {}) }]); };
  let image = next.image;
  let builtImageId;
  if (next.build) {
    await report([{ rolloutId: id, status: "building" }]);
    try { builtImageId = await build(next); image = builtImageId; } catch (e) { return fail(e.message); }
    await report([{ rolloutId: id, status: "pulling", builtImageId }]);
  } else {
    await report([{ rolloutId: id, status: "pulling" }]);
    try { await pull(image, id); } catch (e) { return fail(e.message); }
  }
  await report([{ rolloutId: id, status: "starting" }]);
  emit(id, "deploy", `Starting the new version next to the current one (port ${next.port})`);
  let name;
  try { name = await startContainer(slot, next, image); } catch (e) { return fail(e.message); }
  emit(id, "deploy", `Waiting for ${next.healthPath} to answer`);
  const health = await healthy(name, next);
  if (!health.ok) {
    const tail = await logTail(name);
    emit(id, "app", tail);
    await removeContainer(name);
    return fail(health.reason, tail);
  }
  emit(id, "deploy", `Health check passed (HTTP ${health.status}); switching traffic`);
  running.set(slot, { container: name, port: next.port, domains: next.domains, rolloutId: id });
  try { await routeCaddy(); } catch (e) { log(`routing failed: ${e.message}`); }
  if (next.domains.length) emit(id, "deploy", `Serving at ${next.domains.map((d) => `https://${d}`).join(", ")}`);
  await report([{ rolloutId: id, status: "healthy", logTail: await logTail(name), ...(builtImageId ? { builtImageId } : {}) }]);
  for (const c of await slotContainers(slot)) {
    if (!(c.Names || []).includes(`/${name}`)) { await removeContainer(c.Id); emit(id, "deploy", `Stopped the previous version (${(c.Names?.[0] ?? c.Id).replace(/^\//, "")})`); }
  }
  log(`${slot}: now running ${id}`);
}

// ---------- watched app logs ----------

const logSince = new Map(); // rolloutId -> unix seconds
async function streamAppLogs(slot, current) {
  const r = running.get(slot);
  if (!r || r.rolloutId !== current.rolloutId) return;
  const since = logSince.get(current.rolloutId) ?? Math.floor(Date.now() / 1000) - 60;
  const res = await docker("GET", `/containers/${r.container}/logs?stdout=1&stderr=1&timestamps=1&since=${since}&tail=300`, undefined, { raw: true }).catch(() => null);
  if (!res) return;
  let newest = since;
  for (const line of demux(res.body).split("\n")) {
    const m = /^(\d{4}-\d{2}-\d{2}T[0-9:.]+Z) (.*)$/.exec(line);
    if (!m) continue;
    const t = Math.floor(new Date(m[1]).getTime() / 1000);
    if (t < since) continue;
    newest = Math.max(newest, t + 1);
    emit(current.rolloutId, "app", m[2]);
  }
  logSince.set(current.rolloutId, newest);
}

// ---------- main loop ----------

async function loop() {
  if (!fs.existsSync(DOCKER_SOCKET)) throw new Error("Docker socket not mounted at /var/run/docker.sock");
  fs.mkdirSync(path.join(DATA, "env"), { recursive: true, mode: 0o700 });
  CRED = await credential();
  let lastFacts = 0;
  for (;;) {
    let pollSeconds = 15;
    try {
      const desired = await v19("GET", "/api/hosting/agent/desired", undefined, CRED);
      pollSeconds = Math.min(Math.max(Number(desired.pollSeconds) || 15, 3), 300);
      // Previews whose pull request closed: stop and delete their containers, drop their routes.
      for (const slot of Array.isArray(desired.remove) ? desired.remove : []) {
        if (!SLOT_RE.test(slot) || inflight.has(slot)) continue;
        const containers = await slotContainers(slot);
        const wasRouted = running.delete(slot);
        if (wasRouted || containers.length) {
          if (wasRouted) await routeCaddy().catch((e) => log(`routing failed: ${e.message}`));
          for (const c of containers) await removeContainer(c.Id);
          log(`${slot}: removed (preview closed)`);
        }
      }
      for (const s of desired.slots) {
        if (s.current && valid(s.slot, s.current)) {
          const container = containerName(s.slot, s.current.rolloutId);
          if (!inflight.has(s.slot)) {
            const st = await docker("GET", `/containers/${container}/json`).catch(() => null);
            // After a reboot or a manual cleanup, start the current version again (it already passed its checks).
            if (!st || st.status === 404) {
              try { await pull(s.current.image); await startContainer(s.slot, s.current, s.current.image); log(`${s.slot}: restarted current version`); } catch (e) { log(`${s.slot}: could not restart current version: ${e.message}`); }
            }
            const prev = running.get(s.slot);
            if (!prev || prev.rolloutId !== s.current.rolloutId || prev.domains.join() !== s.current.domains.join()) running.set(s.slot, { container, port: s.current.port, domains: s.current.domains, rolloutId: s.current.rolloutId });
          }
          if (s.current.watchLogs) await streamAppLogs(s.slot, s.current).catch(() => undefined);
        }
        if (s.next && valid(s.slot, s.next) && !inflight.has(s.slot)) {
          inflight.set(s.slot, s.next.rolloutId);
          log(`${s.slot}: rolling out ${s.next.build ? `commit ${s.next.commitSha.slice(0, 12)} (build)` : s.next.image}`);
          apply(s.slot, s.next).catch((e) => log(`${s.slot}: rollout crashed: ${e.message}`)).finally(() => inflight.delete(s.slot));
        }
      }
      await routeCaddy();
      const extra = {};
      if (Date.now() - lastFacts > 60_000) { extra.facts = await facts(); extra.metrics = await metrics(); lastFacts = Date.now(); }
      if (Date.now() - lastTlsCheck > 5 * 60_000) {
        const domains = [...new Set([...running.values()].flatMap((r) => r.domains))];
        extra.routes = await Promise.all(domains.map(checkTls));
        lastTlsCheck = Date.now();
      }
      if (Object.keys(extra).length) await report([], extra);
    } catch (e) {
      log(`cycle failed: ${e.message}`);
      if (/agent_credential_invalid/.test(e.message)) { log("This server was removed or revoked in V19. Stopping."); process.exit(2); }
    }
    await sleep(pollSeconds * 1000);
  }
}

loop().catch((e) => { log(`fatal: ${e.message}`); process.exit(1); });
