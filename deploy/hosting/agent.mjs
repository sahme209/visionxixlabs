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
// logs in V19, its output streams too. Every minute the agent reports CPU, memory and disk (server and per app),
// each app's traffic from Caddy's access log (requests, status codes, latency, busiest paths), a probe of its
// health path, and runtime events (crashed, out of memory, down, up). Every 5 minutes it checks each routed
// domain's HTTPS certificate. Pull-request previews V19 lists under "remove" are stopped and deleted.
//
// Scaling: an app runs `instances` copies behind Caddy (round robin; a copy that fails is taken out for 30s),
// each with optional CPU and memory limits. Changing either replaces copies one at a time, health-checked, so
// the app keeps serving. Scheduled jobs run the app's current image with the job's command, on the minute
// (UTC), at most one run of a job at a time, each capped at 15 minutes.
//
// V19 Batch (docs/product/v19-batch.md): every 10 seconds the agent asks V19 for a batch task assigned to this
// server and runs it in a fresh container of the flow's image with the approved command, up to 3 at a time, each
// with 1 CPU and 2 GB, no added capabilities, stopped at its timeout or when V19 says it was cancelled. Output
// streams to V19 every 3 seconds; the exit code decides success. V19 handles retries, dependencies and SLAs.
//
// Folder deployments (`vxl host deploy`) build like previews from the uploaded folder V19 hands over.
//
// Gradual rollouts: a release V19 sends with `canaryPercent` starts beside the live version instead of replacing
// it. Caddy then splits requests by weight (weighted round robin) so the new copies together get that share; the
// access log records which copy answered, so every minute the agent reports requests, 5xx errors, p95 and a
// health probe for each version. V19 decides when a step moves on, promotes or rolls back; when the slot's
// `current` becomes the canary the old copies are stopped, and when the canary disappears its copies are.
//
// Web analytics: from the same access log, page views (GET requests for HTML answered 2xx/304 by a browser, not a
// bot), top pages, referring sites, devices, browsers and operating systems. Visitors are counted with a hash of IP
// and browser plus a salt that changes every UTC day and stays in this process; no IP address or hash is sent.
//
// Databases: V19 can ask for Postgres 17 or Redis 7 (images pinned here, never taken from V19). Each runs as
// v19-db-<slug> on the private network only (no published port), with its data and backups in Docker volumes.
// Backups: pg_dump (custom format) or a Redis RDB snapshot into the backups volume, keeping the newest N; restores
// replace the current data from one of them. Deleting a database removes its container, data and backups.
//
// Build cache: Docker reuses the layers of earlier builds on this server (steps whose inputs did not change). A
// zero-config Next.js build also starts from the previous build of the same slot: after a build whose image carries
// the label v19.build-cache, it is tagged v19-cache/<slot>:latest and the next build of that slot gets it as the
// V19_BUILD_CACHE build argument (never another slot's). V19 sends a cache generation per app; when it changes
// ("Clear build cache") the next build of each slot runs every step (nocache) and drops that slot's cache image.
// Each build reports seconds, steps and steps reused, which the cockpit shows on the deployment.
//
// Request logs: each minute, every request the app answered with a server error (up to 30), client errors (up to
// 10), slow requests (1 s or more, up to 10) and a random sample of the rest (up to 10) are reported with their
// time, method, path (ids replaced, query removed), status, duration and size. No IP address, header or query is sent.
//
// Runtime logs: each minute, what the live version printed (all copies) is reported with Docker's own timestamp and a
// level read from the text (error, warning, info): up to 60 lines a minute per app environment, errors first, with a
// count of lines left out. V19 Secrets are masked before sending, and V19 removes secret-looking values again.
//
// Zero dependencies: Node's own http client talks to the Docker Engine API over /var/run/docker.sock.
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const VERSION = "0.30.0";
const V19_URL = (process.env.V19_URL || "https://visionxixlabs.com").replace(/\/+$/, "");
const DATA = process.env.V19_HOSTING_DATA || "/data";
const NETWORK = "v19-hosting";
const CADDY = "v19-hosting-caddy";
// Sign in with V19: Caddy asks this agent (on the private network only, never published) whether a visitor of a
// protected address has a valid cookie, and sends the hand-off from V19 here to set it.
const AGENT_HOST = "v19-hosting-agent";
const ACCESS_PORT = 7419;
const ACCESS_COOKIE = "__Host-v19access";
const ACCESS_COOKIE_SECONDS = 12 * 3600;
const SHARE_MAX_SECONDS = 7 * 86400; // the longest share link V19 makes (lib/hosting/hostingShareLinks.ts)
// Set by install.sh --runner-only: no proxy on this machine, so nothing to route and no certificates to check.
const RUNNER_ONLY = process.env.V19_RUNNER_ONLY === "1";
const DOCKER_SOCKET = "/var/run/docker.sock";
const HEALTH_TIMEOUT_MS = 180_000;
const BUILD_TIMEOUT_MS = 30 * 60_000;
const SLOT_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const IMAGE_RE = /^[a-z0-9][a-z0-9._\/:-]{0,254}@sha256:[0-9a-f]{64}$/;
const IMAGE_ID_RE = /^sha256:[0-9a-f]{64}$/;
const TAG_RE = /^v19-build\/[a-z0-9][a-z0-9-]{0,47}:[0-9a-f]{12}$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const JOB_TIMEOUT_MS = 15 * 60_000;
const ACCESS_DIR = path.join(DATA, "caddy-data", "v19-access"); // Caddy's /data/v19-access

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
    ...(lastStorage ? { storage: lastStorage } : {}),
  };
}

// What uses the disk, from Docker's own count, every 10 minutes (counting can take a while on a busy server): V19's
// volumes only (app disks, databases and their backups), all images and how much no container uses, and the build
// cache. Read-only; nothing is deleted here. An unreadable count keeps the last one, which carries its own time.
const STORAGE_EVERY_MS = 10 * 60_000;
const V19_VOLUME_RE = /^v19-(disk|db)-[a-z0-9][a-z0-9-]{0,80}$/;
let lastStorage = null, storageReadAt = 0;
async function readStorage() {
  if (Date.now() - storageReadAt < STORAGE_EVERY_MS) return;
  storageReadAt = Date.now();
  const res = await docker("GET", "/system/df", undefined, { timeoutMs: 120_000 }).catch(() => null);
  const j = res?.status === 200 ? res.json : null;
  if (!j) return;
  const mb = (b) => Math.max(0, Math.round((Number(b) || 0) / 1048576));
  const images = Array.isArray(j.Images) ? j.Images : [];
  const volumes = (Array.isArray(j.Volumes) ? j.Volumes : [])
    .filter((v) => typeof v?.Name === "string" && V19_VOLUME_RE.test(v.Name))
    .slice(0, 200)
    .map((v) => ({ name: v.Name, sizeMb: mb(v.UsageData?.Size > 0 ? v.UsageData.Size : 0) }));
  lastStorage = {
    at: new Date().toISOString(),
    volumes,
    // Layers shared between images count once (LayersSize); an unused image frees only its own layers.
    imagesMb: mb(Number(j.LayersSize) > 0 ? j.LayersSize : images.reduce((a, i) => a + (Number(i.Size) || 0), 0)),
    imagesUnusedMb: mb(images.filter((i) => i.Containers === 0).reduce((a, i) => a + Math.max(0, (Number(i.Size) || 0) - (Number(i.SharedSize) > 0 ? Number(i.SharedSize) : 0)), 0)),
    buildCacheMb: mb((Array.isArray(j.BuildCache) ? j.BuildCache : []).filter((c) => !c.Shared).reduce((a, c) => a + (Number(c.Size) || 0), 0)),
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
    let cpu = 0, mem = 0, seen = 0;
    for (const container of r.containers) {
      const s = await docker("GET", `/containers/${container}/stats?stream=false`, undefined, { timeoutMs: 10_000 }).catch(() => null);
      const j = s?.json;
      if (!j?.cpu_stats) continue;
      const cpuDelta = (j.cpu_stats.cpu_usage?.total_usage ?? 0) - (j.precpu_stats?.cpu_usage?.total_usage ?? 0);
      const sysDelta = (j.cpu_stats.system_cpu_usage ?? 0) - (j.precpu_stats?.system_cpu_usage ?? 0);
      const cpus = j.cpu_stats.online_cpus || 1;
      const usage = (j.memory_stats?.usage ?? 0) - (j.memory_stats?.stats?.inactive_file ?? j.memory_stats?.stats?.cache ?? 0);
      cpu += sysDelta > 0 && cpuDelta > 0 ? (cpuDelta / sysDelta) * cpus * 100 : 0; mem += Math.max(0, usage) / 1048576; seen++;
    }
    if (seen) apps.push({ slot, cpuPercent: cpu, memoryMb: mem });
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
  return v19("POST", "/api/hosting/agent/report", { rollouts, ...(logs.length ? { logs } : {}), ...extra }, CRED).catch((e) => { log(`report failed: ${e.message}`); return null; });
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

// Which cache generation each slot last built with (see "Build cache" above).
const BUILD_CACHE_FILE = path.join(DATA, "build-cache.json");
function readBuildCache() { try { const v = JSON.parse(fs.readFileSync(BUILD_CACHE_FILE, "utf8")); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch { return {}; } }
function saveBuildGeneration(slot, generation) {
  const all = readBuildCache(); all[slot] = generation;
  try { fs.writeFileSync(BUILD_CACHE_FILE, JSON.stringify(all), { mode: 0o600 }); } catch { /* best-effort */ }
}
const cacheImage = (slot) => `v19-cache/${slot}:latest`;

async function build(rollout) {
  const { tag, dockerfile, sourcePath } = rollout.build;
  const slot = rollout.slot;
  const generation = Number.isInteger(rollout.build.cacheGeneration) && rollout.build.cacheGeneration >= 0 ? rollout.build.cacheGeneration : 0;
  const fresh = (readBuildCache()[slot] ?? 0) !== generation;
  let cacheFrom = null;
  if (fresh) await docker("DELETE", `/images/${encodeURIComponent(cacheImage(slot))}?noprune=1`).catch(() => null);
  else if ((await docker("GET", `/images/${encodeURIComponent(cacheImage(slot))}/json`).catch(() => null))?.status === 200) cacheFrom = cacheImage(slot);
  emit(rollout.rolloutId, "build", rollout.kind === "upload" ? `Downloading the uploaded folder (${rollout.commitSha.slice(0, 12)}) from V19` : `Downloading source of commit ${rollout.commitSha.slice(0, 12)} from V19`);
  const tar = await v19("GET", sourcePath, undefined, CRED, { raw: true, timeoutMs: 120_000 });
  emit(rollout.rolloutId, "build", `Building with ${dockerfile} (${Math.max(1, Math.round(tar.length / 1024))} KB of source)`);
  emit(rollout.rolloutId, "build", fresh ? "Build cache cleared: running every step and starting the framework cache from nothing" : cacheFrom ? "Reusing layers from earlier builds and the framework cache of the previous build" : "Reusing layers from earlier builds on this server where nothing changed");
  let imageId = null; let error = null; let lastOutput = ""; let steps = 0; let cachedSteps = 0;
  const startedAt = Date.now();
  const query = `t=${encodeURIComponent(tag)}&dockerfile=${encodeURIComponent(dockerfile)}&rm=1&forcerm=1&labels=${encodeURIComponent(JSON.stringify({ "v19.hosting.commit": rollout.commitSha }))}`
    + (fresh ? "&nocache=1" : "") + (cacheFrom ? `&buildargs=${encodeURIComponent(JSON.stringify({ V19_BUILD_CACHE: cacheFrom }))}` : "");
  const res = await docker("POST", `/build?${query}`, tar, { timeoutMs: BUILD_TIMEOUT_MS, onLine: (line) => {
    let m = null; try { m = JSON.parse(line); } catch { emit(rollout.rolloutId, "build", line); return; }
    if (m.stream) {
      emit(rollout.rolloutId, "build", m.stream);
      const t = m.stream.replace(/\u001b\[[0-9;]*m/g, "").trim();
      const step = /^Step (\d+)\/(\d+) :/.exec(t);
      if (step) steps = Math.max(steps, Number(step[2]));
      if (/^---> Using cache$/.test(t)) cachedSteps += 1;
      if (t && !/^(---> |Step \d+\/\d+ :)/.test(t)) lastOutput = t;
    }
    if (m.status) emit(rollout.rolloutId, "build", `${m.status}${m.progress ? ` ${m.progress}` : ""}`);
    if (m.aux?.ID) imageId = m.aux.ID;
    if (m.error) { error = m.error; emit(rollout.rolloutId, "build", `ERROR: ${m.error}`); }
  } });
  if (res.status !== 200 || error) {
    // "The command '<whole RUN line>' returned a non-zero code: 1" says little; the step's last output line says why.
    const step = /^The command '[\s\S]*' returned a non-zero code: (\d+)$/.exec(String(error ?? ""));
    throw new Error((step && lastOutput ? `build failed (a step exited with code ${step[1]}): ${lastOutput}` : `build failed: ${error ?? `status ${res.status}`}`).slice(0, 280));
  }
  if (!imageId) { const inspect = await docker("GET", `/images/${encodeURIComponent(tag)}/json`); imageId = inspect.json?.Id; }
  if (!IMAGE_ID_RE.test(String(imageId))) throw new Error("build finished without an image");
  const seconds = Math.round((Date.now() - startedAt) / 1000);
  // Keep this build's framework cache for the next build of the same slot (only images V19 generated carry the label).
  const labels = (await docker("GET", `/images/${imageId}/json`).catch(() => null))?.json?.Config?.Labels ?? {};
  let frameworkCache = null;
  if (labels["v19.build-cache"]) {
    await docker("POST", `/images/${imageId}/tag?repo=${encodeURIComponent(`v19-cache/${slot}`)}&tag=latest`).catch(() => null);
    frameworkCache = cacheFrom ? "used" : "started";
  }
  saveBuildGeneration(slot, generation);
  const stats = { seconds, steps, cachedSteps: Math.min(cachedSteps, steps), frameworkCache, fresh };
  emit(rollout.rolloutId, "build", `Built image ${imageId.slice(0, 19)} in ${seconds} s${steps ? ` (${stats.cachedSteps} of ${steps} steps reused)` : ""}`);
  return { imageId, stats };
}

function slotEnv(slot) {
  // Extra settings kept on the server only: /data/env/<slot>.env (KEY=VALUE lines).
  try {
    return fs.readFileSync(path.join(DATA, "env", `${slot}.env`), "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && /^[A-Za-z_][A-Za-z0-9_]*=/.test(l));
  } catch { return []; }
}

const containerName = (slot, rolloutId) => `v19-${slot}-${rolloutId.slice(-10).toLowerCase().replace(/[^a-z0-9]/g, "x")}`;
const NO_LIMITS = "cpu=none;mem=none";
function shortHash(text) { let h = 2166136261; for (const c of text) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36).slice(0, 6); }
// Copy i of a rollout. The first copy without limits keeps the original single-container name (older agents made it).
const copyName = (slot, rolloutId, index, limits) => index === 0 && limits === NO_LIMITS ? containerName(slot, rolloutId) : `${containerName(slot, rolloutId)}-${index}-${shortHash(limits)}`;
function limitsOf(r) { return { label: r.limits?.label || NO_LIMITS, cpu: Number(r.limits?.cpu) > 0 ? Number(r.limits.cpu) : null, memoryMb: Number(r.limits?.memoryMb) > 0 ? Number(r.limits.memoryMb) : null }; }
const instancesOf = (r) => Math.min(Math.max(Number.isInteger(r.instances) ? r.instances : 1, 1), 10);
function envFor(slot, rollout) {
  const pairs = [...rollout.config, ...(rollout.secrets || [])].filter((p) => Array.isArray(p) && ENV_KEY_RE.test(p[0]));
  const host = privateHostOf(rollout);
  return [...pairs.map(([k, v]) => `${k}=${v}`), ...slotEnv(slot), `PORT=${rollout.port}`, ...(host && netOf(rollout) !== NETWORK ? [`V19_PRIVATE_HOST=${host}`] : [])];
}

async function slotContainers(slot) {
  const filters = encodeURIComponent(JSON.stringify({ label: [`v19.hosting.slot=${slot}`] }));
  const res = await docker("GET", `/containers/json?all=1&filters=${filters}`);
  return Array.isArray(res.json) ? res.json : [];
}

async function removeContainer(idOrName) {
  await docker("POST", `/containers/${encodeURIComponent(idOrName)}/stop?t=20`).catch(() => null);
  await docker("DELETE", `/containers/${encodeURIComponent(idOrName)}?force=1`).catch(() => null);
}

function resources(limits) {
  return { ...(limits.cpu ? { NanoCpus: Math.round(limits.cpu * 1e9) } : {}), ...(limits.memoryMb ? { Memory: limits.memoryMb * 1048576, MemorySwap: limits.memoryMb * 1048576 } : {}) };
}

// ---------- private networking (0.28.0): a network per environment, one for previews ----------
// V19 sends `network` (v19-env-<16 hex> for a release, v19-previews otherwise) and, for releases, `privateHost`
// (<app>.internal). Containers join that network, so an environment's apps reach each other by private name and
// never reach another environment's apps or databases. Caddy and this agent join every such network so they can
// still route and check health. Without `network` (an older V19) everything stays on the shared v19-hosting network.
const NET_RE = /^v19-(env-[0-9a-f]{16}|previews)$/;
const PRIVATE_HOST_RE = /^[a-z0-9][a-z0-9-]{0,47}\.internal$/;
const networksReady = new Set();
function netOf(rollout) {
  return typeof rollout?.network === "string" && NET_RE.test(rollout.network) ? rollout.network : NETWORK;
}
function privateHostOf(rollout) {
  return (rollout?.kind || "release") === "release" && typeof rollout?.privateHost === "string" && PRIVATE_HOST_RE.test(rollout.privateHost) ? rollout.privateHost : null;
}
async function ensureNetwork(net) {
  if (net === NETWORK || networksReady.has(net)) return;
  const found = await docker("GET", `/networks/${net}`);
  if (found.status === 404) {
    const made = await docker("POST", "/networks/create", { Name: net, Driver: "bridge", CheckDuplicate: true, Labels: { "v19.hosting.network": "1" } });
    if (made.status !== 201 && made.status !== 409) throw new Error(`could not create the ${net} network (${made.status}${made.json?.message ? `: ${made.json.message}` : ""})`);
  } else if (found.status !== 200) throw new Error(`could not read the ${net} network (${found.status})`);
  // Caddy routes to the apps on it and this agent checks their health. Already connected answers 403/409.
  for (const c of RUNNER_ONLY ? [AGENT_HOST] : [CADDY, AGENT_HOST]) {
    const joined = await docker("POST", `/networks/${net}/connect`, { Container: c });
    if (joined.status !== 200 && joined.status !== 403 && joined.status !== 409 && !/already exists/.test(joined.json?.message ?? "")) throw new Error(`could not connect ${c} to ${net} (${joined.status})`);
  }
  networksReady.add(net);
}
/** HostConfig.NetworkMode plus, for a release, its private name on that network. */
async function networkSpec(rollout, { alias = true } = {}) {
  const net = netOf(rollout);
  await ensureNetwork(net);
  const host = alias && net !== NETWORK ? privateHostOf(rollout) : null;
  return { net, ...(host ? { NetworkingConfig: { EndpointsConfig: { [net]: { Aliases: [host] } } } } : {}) };
}
// Every 5 minutes: check again that Caddy and the agent are on each network (a reinstalled Caddy starts on
// v19-hosting only), then remove the networks of environments that left this server.
let networksTendedAt = 0;
async function tendNetworks(wanted) {
  if (!Array.isArray(wanted) || Date.now() - networksTendedAt < 5 * 60_000) return;
  networksTendedAt = Date.now();
  networksReady.clear();
  for (const net of wanted) if (typeof net === "string" && NET_RE.test(net)) await ensureNetwork(net).catch((e) => log(`network ${net}: ${e.message}`));
  await pruneNetworks(wanted);
}
// Networks of environments that left this server: removed once no app uses them (Caddy and the agent leave first).
async function pruneNetworks(wanted) {
  if (!Array.isArray(wanted)) return;
  const keep = new Set(wanted.filter((n) => typeof n === "string" && NET_RE.test(n)));
  const filters = encodeURIComponent(JSON.stringify({ label: ["v19.hosting.network=1"] }));
  const list = (await docker("GET", `/networks?filters=${filters}`).catch(() => null))?.json;
  if (!Array.isArray(list)) return;
  for (const n of list) {
    if (!NET_RE.test(n.Name) || keep.has(n.Name)) continue;
    const info = (await docker("GET", `/networks/${n.Name}`).catch(() => null))?.json;
    const members = Object.values(info?.Containers ?? {}).map((c) => c.Name);
    if (members.some((m) => m !== CADDY && m !== AGENT_HOST)) continue;
    for (const m of members) await docker("POST", `/networks/${n.Name}/disconnect`, { Container: m, Force: true }).catch(() => null);
    const gone = await docker("DELETE", `/networks/${n.Name}`).catch(() => null);
    if (gone?.status === 204) { networksReady.delete(n.Name); log(`network ${n.Name}: removed (no app uses it any more)`); }
  }
}

// ---------- persistent disk: a Docker volume per slot whose files survive deploys ----------

const DISK_VOLUME_RE = /^v19-disk-[a-z0-9][a-z0-9-]{0,47}$/;
const MOUNT_PATH_RE = /^(\/[A-Za-z0-9._-]+)+$/;
const MOUNT_RESERVED = ["/bin", "/boot", "/dev", "/etc", "/lib", "/lib32", "/lib64", "/libx32", "/proc", "/run", "/sbin", "/sys", "/usr", "/var/run", "/var/lib/docker"];
// The disk V19 sent for this release, checked again here: only the slot's own volume, at a plain folder.
function diskOf(slot, rollout) {
  const d = rollout?.disk;
  if (!d || typeof d !== "object" || d.volume !== `v19-disk-${slot}` || !DISK_VOLUME_RE.test(d.volume)) return null;
  const path = typeof d.mountPath === "string" ? d.mountPath : "";
  if (path.length > 120 || !MOUNT_PATH_RE.test(path) || path.split("/").some((x) => x === "." || x === "..") || MOUNT_RESERVED.some((r) => path === r || path.startsWith(`${r}/`))) return null;
  return { volume: d.volume, mountPath: path };
}
async function diskMounts(slot, rollout) {
  const d = diskOf(slot, rollout);
  if (!d) return {};
  // Creating a volume that exists is a no-op; the label says whose it is.
  await docker("POST", "/volumes/create", { Name: d.volume, Labels: { "v19.hosting.disk": slot } }).catch(() => null);
  return { Mounts: [{ Type: "volume", Source: d.volume, Target: d.mountPath }] };
}

async function startContainer(slot, rollout, image, index = 0) {
  const limits = limitsOf(rollout);
  const name = copyName(slot, rollout.rolloutId, index, limits.label);
  await removeContainer(name);
  const net = await networkSpec(rollout);
  const created = await docker("POST", `/containers/create?name=${name}`, {
    Image: image,
    Env: envFor(slot, rollout),
    ...(net.NetworkingConfig ? { NetworkingConfig: net.NetworkingConfig } : {}),
    Labels: { "v19.hosting.slot": slot, "v19.hosting.rollout": rollout.rolloutId, "v19.hosting.commit": rollout.commitSha, "v19.hosting.kind": rollout.kind || "release", "v19.hosting.index": String(index), "v19.hosting.limits": limits.label },
    HostConfig: { NetworkMode: net.net, RestartPolicy: { Name: "unless-stopped" }, LogConfig: { Type: "json-file", Config: { "max-size": "10m", "max-file": "3" } }, ...resources(limits), ...await diskMounts(slot, rollout) },
  });
  if (created.status !== 201) throw new Error(`create failed: ${created.json?.message ?? created.status}`.slice(0, 280));
  const started = await docker("POST", `/containers/${created.json.Id}/start`);
  if (started.status !== 204 && started.status !== 304) throw new Error(`start failed: ${started.json?.message ?? started.status}`.slice(0, 280));
  return name;
}

// Background workers (no web address, like Render's background workers): V19 sends `worker: true` and no domains, so
// the proxy never routes to them. A worker is healthy once it has kept running for WORKER_SETTLE_MS without exiting or
// restarting; afterwards the minute check asks Docker whether every copy still runs instead of requesting a path.
const WORKER_SETTLE_MS = 15_000;
let workerSlots = new Set();
async function workerHealthy(name, rollout) {
  emit(rollout.rolloutId, "deploy", `Background worker: checking that it keeps running for ${WORKER_SETTLE_MS / 1000} seconds`);
  await sleep(WORKER_SETTLE_MS);
  const info = (await docker("GET", `/containers/${name}/json`).catch(() => null))?.json;
  const st = info?.State;
  if (!st) return { ok: false, reason: "the worker could not be checked" };
  if (!st.Running) return { ok: false, reason: `the app exited (code ${st.ExitCode})` };
  if ((info.RestartCount ?? 0) > 0) return { ok: false, reason: `the worker restarted ${info.RestartCount} time${info.RestartCount === 1 ? "" : "s"} while starting` };
  return { ok: true, status: "running" };
}

async function healthy(name, rollout) {
  if (rollout.worker === true) return workerHealthy(name, rollout);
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

const running = new Map(); // slot -> { containers: [name], port, healthPath, domains, rolloutId, routing, canary?: { containers, rolloutId, percent, port, healthPath } }
/** Replace a slot's live version, keeping any canary running beside it. */
function setLive(slot, live) {
  const canary = running.get(slot)?.canary;
  running.set(slot, canary && canary.rolloutId !== live.rolloutId ? { ...live, canary } : live);
}
/** Integer weights so the canary copies together get `percent` of requests (same as lib/hosting/hostingCanary.ts). */
function canaryWeights(percent, stableCount, canaryCount) {
  const p = Math.min(Math.max(Math.round(percent), 1), 99);
  let stable = (100 - p) * canaryCount, canary = p * stableCount;
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const g = gcd(stable, canary) || 1;
  return { stable: stable / g, canary: canary / g };
}
function upstreamLines(r) {
  const live = [...r.containers].sort().map((c) => `${c}:${r.port}`);
  const c = r.canary && r.canary.containers.length && r.containers.length ? r.canary : null;
  if (!c) return `  reverse_proxy ${live.join(" ")} {\n    lb_policy round_robin\n    lb_try_duration 5s\n    fail_duration 30s\n  }`;
  const w = canaryWeights(c.percent, r.containers.length, c.containers.length);
  const canary = [...c.containers].sort().map((x) => `${x}:${c.port}`);
  return `  reverse_proxy ${[...live, ...canary].join(" ")} {\n    lb_policy weighted_round_robin ${[...live.map(() => w.stable), ...canary.map(() => w.canary)].join(" ")}\n    lb_try_duration 5s\n    fail_duration 30s\n  }`;
}

// Routing rules from V19 (redirects, response headers, password protection). Each value is checked again here
// against the same patterns V19 uses, so nothing can break out of the Caddy configuration.
const FROM_RE = /^\/[A-Za-z0-9._~\/-]{0,200}(\*)?$/;
const MAINTENANCE_MESSAGE_RE = /^[\x20-\x21\x23-\x25\x27-\x3b\x3d\x3f-\x5b\x5d-\x5f\x61-\x7a\x7c\x7e]{1,200}$/;
const TO_RE = /^(?:\/[A-Za-z0-9._~\/%-]{0,300}|https:\/\/[A-Za-z0-9.-]{1,253}(?::\d{1,5})?(?:\/[A-Za-z0-9._~\/%-]{0,300})?)(\*)?$/;
const REWRITE_PATH_RE = /^\/[A-Za-z0-9._~\/%-]{0,300}(\*)?$/;
// Outside sites: a lower-case DNS name with a real top-level domain, never a port, an address or a local name, so a
// rewrite can't reach this server's own containers or the local network.
const REWRITE_SITE_RE = /^https:\/\/((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})(\/[A-Za-z0-9._~\/%-]{0,300})?(\*)?$/;
const PRIVATE_SUFFIXES = [".local", ".localhost", ".internal", ".lan", ".home.arpa", ".intranet", ".corp", ".test", ".invalid", ".example"];
function rewriteOk(x) {
  if (!x || typeof x.from !== "string" || typeof x.to !== "string" || !FROM_RE.test(x.from) || x.from.includes("//") || x.from.split("/").includes("..")) return false;
  if (x.to.endsWith("*") && !x.from.endsWith("*")) return false;
  const site = REWRITE_SITE_RE.exec(x.to);
  if (site) return !PRIVATE_SUFFIXES.some((s) => site[1] === s.slice(1) || site[1].endsWith(s)) && !(site[2] || "").includes("//") && !(site[2] || "").split("/").includes("..");
  return REWRITE_PATH_RE.test(x.to) && !x.to.includes("//") && !x.to.split("/").includes("..") && x.from !== x.to;
}
const HEADER_NAME_RE = /^[A-Za-z0-9-]{1,64}$/;
const HEADER_VALUE_RE = /^[\x20-\x21\x23-\x5b\x5d-\x7a\x7c\x7e]{1,512}$/;
const BCRYPT_RE = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const IP_RE = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?:\/(?:3[0-2]|[12]?\d))?|[0-9a-f:]{2,39}(?:\/(?:12[0-8]|1[01]\d|\d?\d))?)$/;
const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
// Firewall rules (path, methods, User-Agent, one other header; refuse or only count), checked like V19 does.
const FW_ID_RE = /^r[0-9a-z]{1,10}$/;
const FW_CONTAINS_RE = /^[A-Za-z0-9 ._\/:;()+,=@-]{1,80}$/;
const FW_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const FW_FORBIDDEN_HEADERS = ["authorization", "cookie", "proxy-authorization", "host", "user-agent"];
// Protection sets: fixed lists, the same as V19's (a test keeps them equal). Only the mode comes from V19.
const MANAGED_PROBE_PATHS = ["/.env", "/.env.*", "/.git", "/.git/*", "/.svn/*", "/.hg/*", "/.aws/*", "/.ssh/*", "/.DS_Store", "/.htaccess", "/.htpasswd", "/wp-login.php", "/wp-admin/*", "/wp-config.php*", "/xmlrpc.php", "/phpmyadmin*", "/pma/*", "/cgi-bin/*", "/vendor/phpunit/*", "/server-status", "/actuator/*", "/boaform/*", "/HNAP1*"];
const MANAGED_SCANNER_AGENTS = ["sqlmap", "Nikto", "nikto", "Nmap", "nmap", "masscan", "zgrab", "Nuclei", "nuclei", "WPScan", "wpscan", "DirBuster", "gobuster", "Fuzz Faster U Fool", "Acunetix", "Netsparker", "Nessus", "OpenVAS", "ZmEu"];
const managedMode = (v) => (v === "log" || v === "deny" ? v : "off");
// Rate limits: the same checks as V19 (lib/hosting/hostingRateLimits.ts); their ids share the firewall's id space.
const RL_WINDOWS = [10, 60, 600];
function cleanRateLimits(list, ruleIds) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    if (out.length >= 10) break;
    if (!x || !FW_ID_RE.test(x.id) || x.id === "rmprobes" || x.id === "rmscanners" || ruleIds.includes(x.id) || out.some((o) => o.id === x.id) || (x.action !== "deny" && x.action !== "log")) continue;
    if (typeof x.path !== "string" || !FROM_RE.test(x.path) || x.path.includes("//") || x.path.split("/").includes("..")) continue;
    const methods = Array.isArray(x.methods) ? x.methods : [];
    if (methods.length > FW_METHODS.length || !methods.every((m) => FW_METHODS.includes(m))) continue;
    if (!Number.isInteger(x.limit) || x.limit < 1 || x.limit > 10_000 || !RL_WINDOWS.includes(x.windowSeconds)) continue;
    out.push({ id: x.id, action: x.action, path: x.path, methods: [...new Set(methods)], limit: x.limit, windowSeconds: x.windowSeconds });
  }
  return out;
}
function cleanFirewallRules(list) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    if (out.length >= 20) break;
    if (!x || !FW_ID_RE.test(x.id) || out.some((o) => o.id === x.id) || (x.action !== "deny" && x.action !== "log")) continue;
    const pathOk = x.path == null || (typeof x.path === "string" && FROM_RE.test(x.path) && !x.path.includes("//") && !x.path.split("/").includes(".."));
    const methods = Array.isArray(x.methods) ? x.methods : [];
    const methodsOk = methods.length <= FW_METHODS.length && methods.every((m) => FW_METHODS.includes(m));
    const uaOk = x.userAgent == null || (typeof x.userAgent === "string" && FW_CONTAINS_RE.test(x.userAgent));
    const h = x.header;
    const headerOk = h == null || (typeof h.name === "string" && HEADER_NAME_RE.test(h.name) && !FW_FORBIDDEN_HEADERS.includes(h.name.toLowerCase()) && typeof h.contains === "string" && FW_CONTAINS_RE.test(h.contains));
    if (!pathOk || !methodsOk || !uaOk || !headerOk || (x.path == null && !methods.length && x.userAgent == null && h == null)) continue;
    out.push({ id: x.id, action: x.action, path: x.path ?? null, methods: [...new Set(methods)], userAgent: x.userAgent ?? null, header: h ? { name: h.name, contains: h.contains } : null });
  }
  return out;
}
function cleanRouting(r) {
  const domainRedirects = Array.isArray(r?.domainRedirects) ? r.domainRedirects.filter((x) => x && DOMAIN_RE.test(x.from) && DOMAIN_RE.test(x.to) && x.from !== x.to && [301, 302, 307, 308].includes(x.status)).slice(0, 10) : [];
  const redirects = Array.isArray(r?.redirects) ? r.redirects.filter((x) => x && FROM_RE.test(x.from) && TO_RE.test(x.to) && [301, 302, 307, 308].includes(x.status) && (!x.to.endsWith("*") || x.from.endsWith("*"))).slice(0, 50) : [];
  const rewrites = Array.isArray(r?.rewrites) ? r.rewrites.filter(rewriteOk).slice(0, 20) : [];
  const headers = Array.isArray(r?.headers) ? r.headers.filter((x) => x && FROM_RE.test(x.path) && HEADER_NAME_RE.test(x.name) && HEADER_VALUE_RE.test(x.value)).slice(0, 20) : [];
  const okAccount = (a) => a && typeof a.user === "string" && typeof a.hash === "string" && /^[a-z0-9]{1,32}$/.test(a.user) && BCRYPT_RE.test(a.hash);
  const second = okAccount(r?.basicAuth?.automation) && r.basicAuth.automation.user !== r.basicAuth.user ? { user: r.basicAuth.automation.user, hash: r.basicAuth.automation.hash } : null;
  const auth = okAccount(r?.basicAuth) ? { user: r.basicAuth.user, hash: r.basicAuth.hash, automation: second } : null;
  const ips = (list) => Array.isArray(list) ? list.filter((x) => typeof x === "string" && IP_RE.test(x)).slice(0, 100) : [];
  const m = r?.maintenance;
  const maintenance = m && typeof m.message === "string" && MAINTENANCE_MESSAGE_RE.test(m.message) ? { message: m.message, allowIps: ips(m.allowIps).slice(0, 20) } : null;
  // Sign in with V19. Anything sent but unreadable locks the address (nobody in) rather than opening it.
  const ma = r?.memberAccess;
  const memberAccess = ma && typeof ma === "object"
    ? (typeof ma.appId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(ma.appId) && Number.isInteger(ma.version) && ma.version > 0 && typeof ma.key === "string" && /^[A-Za-z0-9_-]{43}$/.test(ma.key)
      ? { appId: ma.appId, version: ma.version, key: ma.key } : { locked: true })
    : null;
  const urls = { trailingSlash: r?.urls?.trailingSlash === "remove" || r?.urls?.trailingSlash === "add" ? r.urls.trailingSlash : "keep", cleanUrls: r?.urls?.cleanUrls === true };
  return { urls, domainRedirects, redirects, rewrites, headers, basicAuth: auth, blockIps: ips(r?.firewall?.blockIps), allowIps: ips(r?.firewall?.allowIps), firewallRules: cleanFirewallRules(r?.firewall?.rules), rateLimits: cleanRateLimits(r?.firewall?.rateLimits, cleanFirewallRules(r?.firewall?.rules).map((x) => x.id)), managed: { probes: managedMode(r?.firewall?.managed?.probes), scanners: managedMode(r?.firewall?.managed?.scanners) }, maintenance, memberAccess };
}
/** The maintenance page: one line of the owner's words, no scripts, nothing fetched. */
function maintenancePage(message) {
  return `<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><meta name=robots content=noindex><title>Down for maintenance</title></head><body style='margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;background:#111;color:#eee'><main style='max-width:32rem;padding:2rem;text-align:center'><h1 style='font-size:1.25rem;font-weight:600'>Down for maintenance</h1><p style='color:#aaa;line-height:1.5'>${message}</p></main></body></html>`;
}
const escapeRe = (s) => s.replace(/[.+?^$()[\]{}|\\]/g, "\\$&");
/** Matchers at site level, then one `route` so the firewall answers first and everything runs in the order written. */
function routingLines(routing, slot = "") {
  const r = cleanRouting(routing);
  const matchers = [];
  const handlers = [];
  if (r.blockIps.length) { matchers.push(`  @v19blocked remote_ip ${r.blockIps.join(" ")}`); handlers.push('    respond @v19blocked "Forbidden" 403'); }
  if (r.allowIps.length) { matchers.push(`  @v19notallowed not remote_ip ${r.allowIps.join(" ")}`); handlers.push('    respond @v19notallowed "Forbidden" 403'); }
  // Protection sets go first: one named matcher each, any listed path or any listed scanner name, counted like a rule.
  if (r.managed.probes !== "off") {
    matchers.push(`  @v19mprobes path ${MANAGED_PROBE_PATHS.join(" ")}`);
    handlers.push("    log_append @v19mprobes v19_rule rmprobes");
    if (r.managed.probes === "deny") handlers.push('    respond @v19mprobes "Forbidden" 403');
  }
  if (r.managed.scanners !== "off") {
    // One line per name: lines for the same header are OR'd (several values on one line are not).
    matchers.push(`  @v19mscanners {\n${MANAGED_SCANNER_AGENTS.map((a) => `    header User-Agent "*${a}*"`).join("\n")}\n  }`);
    handlers.push("    log_append @v19mscanners v19_rule rmscanners");
    if (r.managed.scanners === "deny") handlers.push('    respond @v19mscanners "Forbidden" 403');
  }
  // Firewall rules: every condition of a rule must hold. Each match is tagged in the access log (v19_rule) so V19 can
  // count it; "deny" then answers 403, "log" lets the request through.
  r.firewallRules.forEach((x, i) => {
    const conds = [];
    if (x.path) conds.push(`path ${x.path}`);
    if (x.methods.length) conds.push(`method ${x.methods.join(" ")}`);
    if (x.userAgent) conds.push(`header User-Agent "*${x.userAgent}*"`);
    if (x.header) conds.push(`header ${x.header.name} "*${x.header.contains}*"`);
    matchers.push(`  @v19fw${i} {\n${conds.map((c) => `    ${c}`).join("\n")}\n  }`);
    handlers.push(`    log_append @v19fw${i} v19_rule ${x.id}`);
    if (x.action === "deny") handlers.push(`    respond @v19fw${i} "Forbidden" 403`);
  });
  // Rate limits: this agent counts each visitor address per environment and limit (in memory, a fixed window) and
  // answers 429 with Retry-After over the limit, or 200 to let the request through ("log" only counts).
  if (SLOT_RE.test(slot)) r.rateLimits.forEach((x, i) => {
    const conds = [`path ${x.path}`, ...(x.methods.length ? [`method ${x.methods.join(" ")}`] : [])];
    matchers.push(`  @v19rl${i} {\n${conds.map((c) => `    ${c}`).join("\n")}\n  }`);
    handlers.push(`    forward_auth @v19rl${i} ${AGENT_HOST}:${ACCESS_PORT} {\n      uri /v19/limit?slot=${slot}&rule=${x.id}\n      header_up X-V19-Client {remote_host}\n    }`);
  });
  // Maintenance mode answers before redirects and the password, so nothing of the app is reached; the team's own
  // addresses still get through to check the work. Retry-After tells crawlers to come back; nothing is cached.
  if (r.maintenance) {
    matchers.push(r.maintenance.allowIps.length ? `  @v19maint not remote_ip ${r.maintenance.allowIps.join(" ")}` : "  @v19maint path *");
    // log_skip: maintenance pages are not visits to the app, so they never count as errors, traffic or alerts.
    handlers.push('    log_skip @v19maint', '    header @v19maint Retry-After "600"', '    header @v19maint Cache-Control "no-store"', '    header @v19maint Content-Type "text/html; charset=utf-8"', `    respond @v19maint "${maintenancePage(r.maintenance.message)}" 503`);
  }
  // A whole domain sent elsewhere (www → apex) goes before the password: the destination asks for it if needed.
  r.domainRedirects.forEach((x, i) => {
    matchers.push(`  @v19dr${i} host ${x.from}`);
    handlers.push(`    redir @v19dr${i} https://${x.to}{uri} ${x.status}`);
  });
  // The automation token is a second account beside the people's password, for tests and monitors.
  const accounts = r.basicAuth ? `{\n      ${r.basicAuth.user} ${r.basicAuth.hash}${r.basicAuth.automation ? `\n      ${r.basicAuth.automation.user} ${r.basicAuth.automation.hash}` : ""}\n    }` : "";
  if (r.memberAccess && SLOT_RE.test(slot)) {
    // Sign in with V19: the hand-off back from V19 sets this agent's cookie; a request carrying Basic credentials
    // (the password or the automation token) is checked by Caddy; every other request asks this agent.
    matchers.push("  @v19handoff path /.v19/access");
    handlers.push(`    reverse_proxy @v19handoff ${AGENT_HOST}:${ACCESS_PORT} {\n      header_up X-V19-Slot ${slot}\n    }`);
    if (r.basicAuth) {
      matchers.push('  @v19basic header Authorization "Basic *"', '  @v19member not header Authorization "Basic *"');
      handlers.push(`    basic_auth @v19basic ${accounts}`);
    }
    handlers.push(`    forward_auth ${r.basicAuth ? "@v19member " : ""}${AGENT_HOST}:${ACCESS_PORT} {\n      uri /v19/check?slot=${slot}\n    }`);
  } else if (r.memberAccess) {
    handlers.push('    respond "Not available" 503');
  } else if (r.basicAuth) handlers.push(`    basic_auth ${accounts}`);
  r.redirects.forEach((x, i) => {
    if (x.from.endsWith("*")) {
      const re = `^${escapeRe(x.from.slice(0, -1))}(.*)$`;
      matchers.push(`  @redir${i} path_regexp redir${i} ${re}`);
      handlers.push(`    redir @redir${i} ${x.to.endsWith("*") ? `${x.to.slice(0, -1)}{re.redir${i}.1}` : x.to} ${x.status}`);
    } else handlers.push(`    redir ${x.from} ${x.to} ${x.status}`);
  });
  // URL style (Vercel's cleanUrls and trailingSlash): one 308 to the page's single address, query kept, after the
  // owner's own redirects (so those still match the address as typed). Fixed patterns only; nothing from V19 is written into them.
  if (r.urls.cleanUrls) {
    const slash = r.urls.trailingSlash === "remove" ? "" : "/";
    matchers.push("  @v19cleanroot path /index.html", "  @v19cleanidx path_regexp v19ci ^(.+)/index\\.html$", "  @v19cleanhtml path_regexp v19ch ^(.+)\\.html$");
    handlers.push("    redir @v19cleanroot /{?query} 308", `    redir @v19cleanidx {re.v19ci.1}${slash}{?query} 308`, `    redir @v19cleanhtml {re.v19ch.1}${r.urls.trailingSlash === "add" ? "/" : ""}{?query} 308`);
  }
  if (r.urls.trailingSlash === "remove") {
    matchers.push("  @v19slash path_regexp v19ts ^(.+)/$");
    handlers.push("    redir @v19slash {re.v19ts.1}{?query} 308");
  } else if (r.urls.trailingSlash === "add") {
    matchers.push("  @v19slash path_regexp v19ts ^(.*/[^/.]+)$");
    handlers.push("    redir @v19slash {re.v19ts.1}/{?query} 308");
  }
  for (const h of r.headers) handlers.push(`    header ${h.path} >${h.name} "${h.value}"`);
  // Rewrites last: a path inside the app changes the request and falls through to the app; an outside site is
  // answered here (the visitor's preview password is never sent on).
  r.rewrites.forEach((x, i) => {
    const wild = x.from.endsWith("*");
    let match = x.from;
    if (wild) { matchers.push(`  @rw${i} path_regexp rw${i} ^${escapeRe(x.from.slice(0, -1))}(.*)$`); match = `@rw${i}`; }
    const site = REWRITE_SITE_RE.exec(x.to);
    const base = site ? (site[2] || "/") : x.to;
    const target = x.to.endsWith("*") ? `${(site ? base : base.slice(0, -1)).replace(/\*$/, "")}{re.rw${i}.1}` : base;
    if (!site) { handlers.push(`    rewrite ${match} ${target}`); return; }
    handlers.push(`    handle ${match} {\n      rewrite * ${target}\n      reverse_proxy https://${site[1]} {\n        header_up Host {upstream_hostport}${r.basicAuth || r.memberAccess ? "\n        header_up -Authorization" : ""}${r.memberAccess ? "\n        header_up -Cookie" : ""}\n      }\n    }`);
  });
  return handlers.length ? [...matchers, "  route {", ...handlers, "  }"] : matchers;
}
let lastCaddyfile = "";
let lastRouteError = "";
let lastTlsCheck = 0;
let routeLock = Promise.resolve();
function routeCaddy() {
  const next = routeLock.then(async () => {
    const email = process.env.V19_ACME_EMAIL ? `\n  email ${process.env.V19_ACME_EMAIL}` : "";
    // Local test servers only: certificates from Caddy's own authority instead of Let's Encrypt.
    const local = process.env.V19_HOSTING_TLS === "internal" ? "\n  local_certs" : "";
    // One site per slot: every healthy copy is an upstream; Caddy's JSON access log feeds V19's traffic charts
    // and records which copy answered (so a gradual rollout's versions can be compared).
    const blocks = [...running.entries()].filter(([, r]) => r.domains.length && r.containers.length).sort(([a], [b]) => a.localeCompare(b)).map(([slot, r]) => [
      `${r.domains.join(", ")} {`, "  encode zstd gzip", ...routingLines(r.routing, slot),
      `  log {\n    output file /data/v19-access/${slot}.log {\n      roll_size 10MiB\n      roll_keep 2\n    }\n    format json\n  }`,
      "  log_append upstream {http.reverse_proxy.upstream.hostport}",
      upstreamLines(r),
      "}",
    ].join("\n"));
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

const PRE_DEPLOY_MAX_SECONDS = 30 * 60;
/**
 * Run a release's pre-deploy command with the new image, the app's variables and secrets and its private network.
 * Its output goes to the deploy log as app output. Exit 0 is a pass; anything else (or the time limit) fails the
 * deploy before the new version starts, so the live one keeps serving.
 */
async function runPreDeploy(slot, next, image) {
  const id = next.rolloutId;
  const command = typeof next.preDeploy.command === "string" ? next.preDeploy.command : "";
  const seconds = Math.min(Math.max(Number.isInteger(next.preDeploy.timeoutSeconds) ? next.preDeploy.timeoutSeconds : 600, 60), PRE_DEPLOY_MAX_SECONDS);
  if (!command.trim() || command.length > 1000) return { ok: false, reason: "pre-deploy command could not start: the command V19 sent is not valid" };
  const name = `${containerName(slot, id)}-predeploy`;
  const minutes = `${Math.round(seconds / 60)} minute${Math.round(seconds / 60) === 1 ? "" : "s"}`;
  emit(id, "deploy", `Running the pre-deploy command before the new version starts (up to ${minutes}): ${command.length > 120 ? `${command.slice(0, 117)}...` : command}`);
  await docker("DELETE", `/containers/${name}?force=1`).catch(() => null);
  try {
    const created = await docker("POST", `/containers/create?name=${name}`, {
      Image: image, Env: envFor(slot, next), Cmd: ["sh", "-c", command],
      Labels: { "v19.hosting.predeploy": slot, "v19.hosting.rollout": id },
      HostConfig: { NetworkMode: (await networkSpec(next, { alias: false })).net, LogConfig: { Type: "json-file", Config: { "max-size": "5m", "max-file": "1" } }, ...resources(limitsOf(next)), ...await diskMounts(slot, next) },
    });
    if (created.status !== 201) return { ok: false, reason: `pre-deploy command could not start: ${created.json?.message ?? created.status}`.slice(0, 280) };
    const started = await docker("POST", `/containers/${created.json.Id}/start`);
    if (started.status !== 204 && started.status !== 304) return { ok: false, reason: `pre-deploy command could not start: ${started.json?.message ?? started.status}`.slice(0, 280) };
    const waited = await docker("POST", `/containers/${created.json.Id}/wait`, undefined, { timeoutMs: seconds * 1000 }).catch(() => null);
    const timedOut = !waited || waited.status !== 200;
    if (timedOut) await docker("POST", `/containers/${created.json.Id}/kill`).catch(() => null);
    const tail = await logTail(name);
    for (const line of tail.split("\n").filter(Boolean).slice(-200)) emit(id, "app", line);
    if (timedOut) return { ok: false, reason: `pre-deploy command ran past ${minutes}`, tail };
    const code = waited.json?.StatusCode;
    if (code !== 0) return { ok: false, reason: `pre-deploy command failed (exit code ${code ?? "unknown"})`, tail };
    emit(id, "deploy", "Pre-deploy command finished (exit code 0)");
    return { ok: true };
  } finally {
    await docker("DELETE", `/containers/${name}?force=1`).catch(() => null);
  }
}

// Stop (not remove) the slot's live copies so the new version gets the disk alone. Jobs are left alone.
async function pauseLive(slot, id, disk) {
  const live = (await slotContainers(slot)).filter((c) => !c.Labels?.["v19.hosting.job"] && c.State === "running");
  if (!live.length) return [];
  emit(id, "deploy", `This app keeps files in ${disk.mountPath}, so the current version stops before the new one starts (it doesn't answer for a few seconds)`);
  for (const c of live) await docker("POST", `/containers/${encodeURIComponent(c.Id)}/stop?t=20`).catch(() => null);
  return live.map((c) => c.Id);
}
async function resumeLive(slot, id, ids) {
  let back = 0;
  for (const c of ids) { const r = await docker("POST", `/containers/${encodeURIComponent(c)}/start`).catch(() => null); if (r && (r.status === 204 || r.status === 304)) back++; }
  emit(id, "deploy", back === ids.length ? "Started the previous version again on the same disk" : `Could not start ${ids.length - back} cop${ids.length - back === 1 ? "y" : "ies"} of the previous version again; V19 brings it back on its next check`);
  log(`${slot}: previous version started again (${back}/${ids.length})`);
}

// A deleted disk's files and backups: remove the slot's volumes once no copy uses them (Docker refuses while one does; tried again next poll).
const disksGone = new Set();
const DISK_REMOVE_RE = /^v19-disk-[a-z0-9][a-z0-9-]{0,47}(-backups)?$/;
async function removeDisks(desired) {
  const inUse = new Set((desired.slots || []).flatMap((s) => [s.current, s.next, s.canary].filter(Boolean).map((r) => diskOf(s.slot, r)?.volume).filter(Boolean)));
  for (const v of [...inUse]) inUse.add(`${v}-backups`);
  for (const v of inUse) disksGone.delete(v);
  for (const v of Array.isArray(desired.removeDisks) ? desired.removeDisks : []) {
    if (typeof v !== "string" || !DISK_REMOVE_RE.test(v) || inUse.has(v) || disksGone.has(v)) continue;
    const res = await docker("DELETE", `/volumes/${encodeURIComponent(v)}`).catch(() => null);
    if (res && (res.status === 204 || res.status === 404)) { disksGone.add(v); if (res.status === 204) log(`${v}: deleted the disk's files`); }
    else if (res?.status === 409) log(`${v}: still used by a copy; deleting its files on a later check`);
  }
}

// ---------- persistent disk backups: compressed copies of a slot's volume, kept on this server ----------
//
// V19 sends `desiredDiskBackups` per slot with a disk: the backup owed now (token d<day>/m<ms>, same scheme as databases)
// and a waiting restore (r<ms>). The work runs in a throwaway container of the HTTPS proxy's own image (it has sh and
// tar, so nothing new is pulled), with no network, the disk mounted read-only for a backup, and the backups volume
// `v19-disk-<slot>-backups`. A restore stops the slot's live copies, backs the current files up first, replaces them
// with the backup's and starts the copies again. Tokens already handled are kept on disk so a restart never repeats one.
const DISK_BACKUP_FILE_RE = /^[a-z0-9][a-z0-9-]{0,80}\.tar\.gz$/;
const DISK_TOKEN_RE = /^[mdr]\d{1,14}$/;
const DISK_TOKENS_FILE = path.join(DATA, "disk-tokens.json");
const diskBusy = new Set(); // slots with a backup or restore running
const diskReports = []; // waiting to be reported
let diskTokens = null;
let diskBackupsListedAt = 0;
function diskDone(slot, token) {
  if (!diskTokens) { try { diskTokens = JSON.parse(fs.readFileSync(DISK_TOKENS_FILE, "utf8")) ?? {}; } catch { diskTokens = {}; } }
  if (token === undefined) return diskTokens[slot] ?? [];
  diskTokens[slot] = [...(diskTokens[slot] ?? []), token].slice(-50);
  try { fs.writeFileSync(DISK_TOKENS_FILE, JSON.stringify(diskTokens), { mode: 0o600 }); } catch { /* best-effort */ }
}
const diskStamp = () => new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15).toLowerCase();
const volumeExists = async (name) => (await docker("GET", `/volumes/${encodeURIComponent(name)}`).catch(() => null))?.status === 200;

// Runs `script` with the disk at /disk (read-only unless rw) and the backups at /backups; returns exit code and output.
async function diskHelper(slot, script, { rw = false, disk = true, timeoutMs = 60 * 60_000 } = {}) {
  const proxy = await docker("GET", `/containers/${CADDY}/json`).catch(() => null);
  const image = proxy?.json?.Image;
  if (proxy?.status !== 200 || typeof image !== "string") throw new Error("the HTTPS proxy is not on this server, so there is nothing to copy the files with");
  const name = `v19-disk-helper-${slot}`;
  await docker("DELETE", `/containers/${name}?force=1`).catch(() => null);
  await docker("POST", "/volumes/create", { Name: `v19-disk-${slot}-backups`, Labels: { "v19.hosting.disk-backups": slot } }).catch(() => null);
  const binds = [...(disk ? [`v19-disk-${slot}:/disk${rw ? "" : ":ro"}`] : []), `v19-disk-${slot}-backups:/backups`];
  try {
    const created = await docker("POST", `/containers/create?name=${name}`, {
      Image: image, Entrypoint: ["sh", "-c"], Cmd: [script], User: "0:0",
      Labels: { "v19.hosting.disk-helper": slot },
      HostConfig: { NetworkMode: "none", Binds: binds, LogConfig: { Type: "json-file", Config: { "max-size": "1m", "max-file": "1" } } },
    });
    if (created.status !== 201) throw new Error(`could not start the copy: ${created.json?.message ?? created.status}`.slice(0, 280));
    const started = await docker("POST", `/containers/${created.json.Id}/start`);
    if (started.status !== 204 && started.status !== 304) throw new Error(`could not start the copy: ${started.json?.message ?? started.status}`.slice(0, 280));
    const waited = await docker("POST", `/containers/${created.json.Id}/wait`, undefined, { timeoutMs }).catch(() => null);
    if (!waited || waited.status !== 200) { await docker("POST", `/containers/${created.json.Id}/kill`).catch(() => null); throw new Error(`the copy ran past ${Math.round(timeoutMs / 60_000)} minutes`); }
    return { code: waited.json?.StatusCode ?? null, output: await logTail(name) };
  } finally {
    await docker("DELETE", `/containers/${name}?force=1`).catch(() => null);
  }
}

const LIST_BACKUPS = 'for f in /backups/*.tar.gz; do [ -f "$f" ] && echo "$(stat -c "%s %Y" "$f") $(basename "$f")"; done; true';
function parseBackupList(output) {
  return output.split("\n").map((l) => /^(\d+) (\d+) (\S+)$/.exec(l.trim())).filter((m) => m && DISK_BACKUP_FILE_RE.test(m[3]))
    .map((m) => ({ file: m[3], sizeBytes: Number(m[1]), at: new Date(Number(m[2]) * 1000).toISOString() })).sort((a, b) => b.at.localeCompare(a.at));
}
const lastLine = (r) => (r.output.trim().split("\n").pop() || `exit ${r.code}`).slice(0, 280);

async function listDiskBackups(slot) {
  if (!(await volumeExists(`v19-disk-${slot}-backups`))) return [];
  const r = await diskHelper(slot, LIST_BACKUPS, { disk: false, timeoutMs: 60_000 });
  if (r.code !== 0) throw new Error(lastLine(r));
  return parseBackupList(r.output);
}

async function backupDisk(slot, keepRaw) {
  if (!(await volumeExists(`v19-disk-${slot}`))) throw new Error("the disk has no files yet: deploy this environment once with the disk on");
  const keep = Math.min(Math.max(Number.isInteger(keepRaw) ? keepRaw : 7, 1), 30);
  const file = `${slot}-${diskStamp()}.tar.gz`;
  // Newest first by time; everything after `keep` goes. Only our own file names are ever removed.
  const script = `f=/backups/${file}; tar -czf "$f.part" -C /disk . || { rm -f "$f.part"; echo "could not read every file of the disk"; exit 1; }; mv "$f.part" "$f" && ls -1t /backups/*.tar.gz | tail -n +${keep + 1} | xargs -r rm -f; ${LIST_BACKUPS}`;
  const r = await diskHelper(slot, script);
  if (r.code !== 0) throw new Error(lastLine(r));
  return { file, backups: parseBackupList(r.output) };
}

async function restoreDisk(slot, file) {
  if (!DISK_BACKUP_FILE_RE.test(file)) throw new Error("not a backup of this disk");
  if (!(await volumeExists(`v19-disk-${slot}-backups`))) throw new Error("that backup is no longer on the server");
  const live = (await slotContainers(slot)).filter((c) => !c.Labels?.["v19.hosting.job"] && c.State === "running");
  for (const c of live) await docker("POST", `/containers/${encodeURIComponent(c.Id)}/stop?t=20`).catch(() => null);
  try {
    const before = `${slot}-${diskStamp()}-before-restore.tar.gz`;
    // Check the backup reads in full before anything changes, keep the current files, then swap them.
    const script = `f=/backups/${file}; [ -f "$f" ] || { echo "that backup is no longer on the server"; exit 3; }; tar -tzf "$f" >/dev/null || { echo "the backup file is damaged; nothing was changed"; exit 4; }; tar -czf /backups/${before}.part -C /disk . && mv /backups/${before}.part /backups/${before} || { rm -f /backups/${before}.part; echo "could not back up the current files first; nothing was changed"; exit 5; }; find /disk -mindepth 1 -maxdepth 1 -exec rm -rf {} + && tar -xzf "$f" -C /disk || { echo "restoring stopped part-way; the files before it are in ${before}"; exit 6; }; ${LIST_BACKUPS}`;
    const r = await diskHelper(slot, script, { rw: true });
    if (r.code !== 0) throw new Error(lastLine(r));
    return { backups: parseBackupList(r.output) };
  } finally {
    let back = 0;
    for (const c of live) { const s = await docker("POST", `/containers/${encodeURIComponent(c.Id)}/start`).catch(() => null); if (s && (s.status === 204 || s.status === 304)) back++; }
    if (live.length) log(`${slot}: started the app again after the disk restore (${back}/${live.length})`);
  }
}

// ---------- off-server backups: copy a backup file to the workspace's own S3 bucket ----------
// V19 sends `offsiteUploads` [{ copyId, source: disk|database, name, file, url }]: a 15-minute presigned PUT for one
// object in the customer's bucket. The file is read straight out of the backups volume through Docker's archive
// endpoint (nothing is pulled, no AWS key ever reaches this server) and streamed to the address. Reported as `offsite`.
const offsiteBusy = new Set();
const OFFSITE_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;
function offsiteUrlOk(raw) {
  try { const u = new URL(raw); return u.protocol === "https:" && (u.hostname === "amazonaws.com" || u.hostname.endsWith(".amazonaws.com")) && !u.username && !u.password; } catch { return false; }
}
function dockerStream(apiPath, timeoutMs = 60 * 60_000) {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath: DOCKER_SOCKET, path: `/v1.43${apiPath}`, method: "GET", timeout: timeoutMs }, (res) => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error(res.statusCode === 404 ? "that backup is no longer on the server" : `could not read the backup (${res.statusCode})`)); return; }
      resolve(res);
    });
    req.on("timeout", () => req.destroy(new Error("reading the backup timed out")));
    req.on("error", reject);
    req.end();
  });
}
// Docker hands one file as a tar: a 512-byte header (size in octal at 124), then the bytes.
async function uploadFromTar(stream, url) {
  const it = stream[Symbol.asyncIterator]();
  let buf = Buffer.alloc(0);
  while (buf.length < 512) { const n = await it.next(); if (n.done) throw new Error("the backup could not be read"); buf = Buffer.concat([buf, n.value]); }
  const header = buf.subarray(0, 512);
  const type = String.fromCharCode(header[156]);
  if (type !== "0" && type !== "\0") throw new Error("the backup is not a plain file");
  const size = parseInt(header.subarray(124, 136).toString("latin1").replace(/\0/g, "").trim(), 8);
  if (!Number.isSafeInteger(size) || size < 0 || size > 5 * 1024 ** 3) throw new Error("the backup is larger than 5 GB, more than one upload allows");
  return await new Promise((resolve, reject) => {
    const req = https.request(url, { method: "PUT", headers: { "Content-Length": size }, timeout: 60 * 60_000 }, (res) => {
      let body = ""; res.on("data", (c) => { if (body.length < 2000) body += c; });
      res.on("end", () => res.statusCode === 200 ? resolve(size) : reject(new Error(`the bucket refused the copy (${res.statusCode}${/<Code>([A-Za-z]+)<\/Code>/.exec(body)?.[1] ? ` ${/<Code>([A-Za-z]+)<\/Code>/.exec(body)[1]}` : ""})`)));
    });
    req.on("timeout", () => req.destroy(new Error("the copy timed out")));
    req.on("error", (e) => reject(new Error(`could not reach the bucket: ${e.message}`.slice(0, 200))));
    (async () => {
      let left = size;
      const write = (chunk) => new Promise((ok) => { if (!req.write(chunk)) req.once("drain", ok); else ok(); });
      let rest = buf.subarray(512);
      while (left > 0) {
        if (!rest.length) { const n = await it.next(); if (n.done) throw new Error("the backup ended early"); rest = n.value; }
        const part = rest.subarray(0, Math.min(left, rest.length));
        rest = rest.subarray(part.length); left -= part.length;
        await write(part);
      }
      req.end();
      stream.destroy();
    })().catch((e) => { req.destroy(e); stream.destroy(); });
  });
}
async function uploadBackup(u) {
  if (u.source === "database") return uploadFromTar(await dockerStream(`/containers/${dbName(u.name)}/archive?path=${encodeURIComponent(`/backups/${u.file}`)}`), u.url);
  // A disk's backups live in a volume: a helper container that never starts gives the archive endpoint a way in.
  const proxy = await docker("GET", `/containers/${CADDY}/json`).catch(() => null);
  const image = proxy?.json?.Image;
  if (proxy?.status !== 200 || typeof image !== "string") throw new Error("the HTTPS proxy is not on this server, so there is nothing to read the backup with");
  const name = `v19-offsite-${u.name}`.slice(0, 120);
  await docker("DELETE", `/containers/${name}?force=1`).catch(() => null);
  const created = await docker("POST", `/containers/create?name=${name}`, { Image: image, Entrypoint: ["true"], Labels: { "v19.hosting.offsite": u.name }, HostConfig: { NetworkMode: "none", Binds: [`v19-disk-${u.name}-backups:/backups:ro`] } });
  if (created.status !== 201) throw new Error(`could not open the backups: ${created.json?.message ?? created.status}`.slice(0, 200));
  try { return await uploadFromTar(await dockerStream(`/containers/${created.json.Id}/archive?path=${encodeURIComponent(`/backups/${u.file}`)}`), u.url); }
  finally { await docker("DELETE", `/containers/${created.json.Id}?force=1`).catch(() => null); }
}
function tendOffsite(desired) {
  const list = Array.isArray(desired.offsiteUploads) ? desired.offsiteUploads : [];
  for (const u of list.slice(0, 4)) {
    if (!u || typeof u.copyId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(u.copyId) || offsiteBusy.has(u.copyId)) continue;
    const nameOk = u.source === "disk" ? SLOT_RE.test(u.name) : u.source === "database" ? DB_SLUG_RE.test(u.name) : false;
    if (!nameOk || typeof u.file !== "string" || !OFFSITE_FILE_RE.test(u.file) || typeof u.url !== "string" || !offsiteUrlOk(u.url)) continue;
    offsiteBusy.add(u.copyId);
    log(`${u.name}: copying backup ${u.file} to the workspace's bucket`);
    uploadBackup(u)
      .then((size) => { log(`${u.name}: copied ${u.file} off the server (${Math.round(size / 1024)} KB)`); return report([], { offsite: [{ copyId: u.copyId, ok: true, sizeBytes: size }] }); })
      .catch((e) => { log(`${u.name}: could not copy ${u.file}: ${e.message}`); return report([], { offsite: [{ copyId: u.copyId, ok: false, error: String(e.message).slice(0, 200) }] }); })
      .finally(() => setTimeout(() => offsiteBusy.delete(u.copyId), 60_000).unref());
  }
}

async function tendDiskBackups(desired) {
  const list = Array.isArray(desired.diskBackups) ? desired.diskBackups.filter((d) => d && typeof d.slot === "string" && SLOT_RE.test(d.slot)) : [];
  for (const d of list) {
    if (diskBusy.has(d.slot)) continue;
    const done = diskDone(d.slot);
    const restore = d.restore && typeof d.restore.token === "string" && DISK_TOKEN_RE.test(d.restore.token) && typeof d.restore.file === "string" && DISK_BACKUP_FILE_RE.test(d.restore.file) ? d.restore : null;
    if (restore && !done.includes(restore.token)) {
      if (inflight.has(d.slot)) continue; // a deploy or check is running; restore once it is done
      diskDone(d.slot, restore.token);
      diskBusy.add(d.slot); inflight.set(d.slot, "disk-restore");
      log(`${d.slot}: restoring the disk from ${restore.file}`);
      restoreDisk(d.slot, restore.file)
        .then((r) => diskReports.push({ slot: d.slot, restore: { token: restore.token, ok: true }, backups: r.backups }), (e) => diskReports.push({ slot: d.slot, restore: { token: restore.token, ok: false, error: e.message } }))
        .finally(() => { diskBusy.delete(d.slot); if (inflight.get(d.slot) === "disk-restore") inflight.delete(d.slot); });
      continue;
    }
    const token = d.backup?.token;
    if (typeof token === "string" && DISK_TOKEN_RE.test(token) && !done.includes(token)) {
      diskDone(d.slot, token);
      diskBusy.add(d.slot);
      log(`${d.slot}: backing up the disk`);
      backupDisk(d.slot, d.backup.keep)
        .then((b) => diskReports.push({ slot: d.slot, backup: { token, ok: true, file: b.file }, backups: b.backups }), (e) => diskReports.push({ slot: d.slot, backup: { token, ok: false, error: e.message } }))
        .finally(() => diskBusy.delete(d.slot));
    }
  }
  // Every 10 minutes, the backups really on disk.
  if (list.length && Date.now() - diskBackupsListedAt > 10 * 60_000) {
    diskBackupsListedAt = Date.now();
    for (const d of list) {
      if (diskBusy.has(d.slot)) continue;
      const backups = await listDiskBackups(d.slot).catch(() => null); // unreadable is not "none"
      if (backups) diskReports.push({ slot: d.slot, backups });
    }
  }
}

// ---------- v19.json deploy settings ----------
// An Automatic build carries v19.json's deploy settings in its image as the label v19.deploy (base64 JSON, made by
// zeroConfig.ts). V19 sends `repoConfig: true` only for Automatic builds, so a pulled image's own labels never steer a
// deploy. The file wins over Settings for its commit: preDeploy null runs none, a command runs that command (releases
// only; previews never run one, whatever the label says), healthCheckPath replaces the path to wait for. A label that
// doesn't read cleanly is ignored as a whole, so it never half-applies.
const DEPLOY_LABEL = "v19.deploy";
const HEALTH_PATH_RE = /^\/[A-Za-z0-9._~\/-]*$/;
const PRE_DEPLOY_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function deployFromLabel(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/=]{1,4000}$/.test(value)) return null;
  let o;
  try { o = JSON.parse(Buffer.from(value, "base64").toString("utf8")); } catch { return null; }
  if (!o || typeof o !== "object" || Array.isArray(o) || o.v !== 1) return null;
  const out = {};
  if ("preDeploy" in o) {
    const p = o.preDeploy;
    if (p === null) out.preDeploy = null;
    else {
      if (!p || typeof p.command !== "string" || !p.command.trim() || p.command.length > 1000 || PRE_DEPLOY_CONTROL.test(p.command)) return null;
      if (!Number.isInteger(p.timeoutMinutes) || p.timeoutMinutes < 1 || p.timeoutMinutes > 30) return null;
      out.preDeploy = { command: p.command, timeoutSeconds: p.timeoutMinutes * 60 };
    }
  }
  if ("healthCheckPath" in o) {
    if (typeof o.healthCheckPath !== "string" || o.healthCheckPath.length > 200 || !HEALTH_PATH_RE.test(o.healthCheckPath)) return null;
    out.healthPath = o.healthCheckPath;
  }
  return out;
}

/** The rollout with v19.json's deploy settings from the image applied; `changed` lists what the file set. */
async function withFileSettings(next, image) {
  if (!next.repoConfig) return { next, changed: [] };
  const labels = (await docker("GET", `/images/${encodeURIComponent(image)}/json`).catch(() => null))?.json?.Config?.Labels ?? {};
  if (!labels[DEPLOY_LABEL]) return { next, changed: [] };
  const file = deployFromLabel(labels[DEPLOY_LABEL]);
  if (!file) { emit(next.rolloutId, "deploy", "The v19.json deploy settings in this build could not be read; using the app's Settings"); return { next, changed: [] }; }
  const out = { ...next }, changed = [];
  if ("preDeploy" in file && (next.kind || "release") === "release") {
    if (file.preDeploy) out.preDeploy = file.preDeploy; else delete out.preDeploy;
    changed.push(file.preDeploy ? "pre-deploy command" : "no pre-deploy command");
  }
  if (file.healthPath) { out.healthPath = file.healthPath; changed.push(`health check path ${file.healthPath}`); }
  return { next: out, changed };
}

async function apply(slot, next) {
  const id = next.rolloutId;
  const origHealthPath = next.healthPath;
  const fail = async (reason, tail) => { emit(id, "deploy", `Failed: ${reason}. The previous version keeps serving.`); log(`${slot}: failed (${reason})`); await report([{ rolloutId: id, status: "failed", reason, ...(tail ? { logTail: tail } : {}) }]); };
  // A member can cancel a deploy in V19 while it runs: V19 answers each report (and a `check`) with the cancelled ids.
  // The agent stops at the next step; a build already running finishes first and nothing it built starts.
  const cancelled = async (answer) => {
    if (!Array.isArray(answer?.cancelled) || !answer.cancelled.includes(id)) return false;
    emit(id, "deploy", "Cancelled in V19; stopping here. The previous version keeps serving."); log(`${slot}: ${id} cancelled`);
    return true;
  };
  let image = next.image;
  let builtImageId;
  if (next.build) {
    if (await cancelled(await report([{ rolloutId: id, status: "building" }]))) return;
    let buildStats;
    try { ({ imageId: builtImageId, stats: buildStats } = await build({ ...next, slot })); image = builtImageId; } catch (e) { return fail(e.message); }
    if (await cancelled(await report([{ rolloutId: id, status: "pulling", builtImageId, buildStats }]))) return;
  } else {
    if (await cancelled(await report([{ rolloutId: id, status: "pulling" }]))) return;
    try { await pull(image, id); } catch (e) { return fail(e.message); }
  }
  const fileSettings = await withFileSettings(next, image);
  next = fileSettings.next;
  if (fileSettings.changed.length) emit(id, "deploy", `From v19.json in this commit: ${fileSettings.changed.join(", ")}`);
  if (await cancelled(await report([{ rolloutId: id, status: "starting", ...(next.healthPath !== origHealthPath ? { healthPath: next.healthPath } : {}) }]))) return;
  // The pre-deploy command (migrations): once, in a throwaway container of the new version, before any copy starts.
  if (next.preDeploy) {
    const outcome = await runPreDeploy(slot, next, image);
    if (!outcome.ok) return fail(outcome.reason, outcome.tail);
    if (await cancelled(await report([], { check: [id] }))) return;
  }
  const disk = diskOf(slot, next);
  const count = disk ? 1 : instancesOf(next), limits = limitsOf(next);
  // A persistent disk belongs to one copy at a time: the live version stops first and starts again if the new one fails.
  const paused = disk ? await pauseLive(slot, id, disk) : [];
  const resume = async () => { if (paused.length) await resumeLive(slot, id, paused); };
  emit(id, "deploy", `Starting ${count === 1 ? "the new version" : `${count} copies of the new version`}${disk ? ` with the disk at ${disk.mountPath}` : " next to the current one"} (port ${next.port}${limits.cpu ? `, ${limits.cpu} CPU` : ""}${limits.memoryMb ? `, ${limits.memoryMb} MB memory` : ""} each)`);
  const names = [];
  try { for (let i = 0; i < count; i++) names.push(await startContainer(slot, next, image, i)); }
  catch (e) { for (const n of names) await removeContainer(n); await resume(); return fail(e.message); }
  if (next.worker !== true) emit(id, "deploy", `Waiting for ${next.healthPath} to answer${count > 1 ? " on every copy" : ""}`);
  const results = await Promise.all(names.map((n) => healthy(n, next)));
  const bad = results.findIndex((h) => !h.ok);
  if (bad !== -1) {
    const tail = await logTail(names[bad]);
    emit(id, "app", tail);
    for (const n of names) await removeContainer(n);
    await resume();
    return fail(count > 1 ? `copy ${bad + 1}: ${results[bad].reason}` : results[bad].reason, tail);
  }
  // Last chance before any traffic moves: a deploy cancelled while its copies started stops here.
  if (await cancelled(await report([], { check: [id] }))) { for (const n of names) await removeContainer(n); await resume(); return; }
  const live = running.get(slot);
  if (next.canaryPercent && !disk && live && live.containers.length) {
    // Gradual rollout: the new copies join the live ones and get a share of requests; nothing is stopped yet.
    emit(id, "deploy", `Health check passed (HTTP ${results[0].status}); sending ${next.canaryPercent}% of traffic to the new version, ${100 - next.canaryPercent}% stays on the live one`);
    const old = live.canary;
    running.set(slot, { ...live, canary: { containers: names, rolloutId: id, percent: next.canaryPercent, port: next.port, healthPath: next.healthPath } });
    try { await routeCaddy(); } catch (e) { log(`routing failed: ${e.message}`); }
    await report([{ rolloutId: id, status: "healthy", logTail: await logTail(names[0]), ...(builtImageId ? { builtImageId } : {}) }]);
    if (old) for (const n of old.containers) await removeContainer(n);
    log(`${slot}: ${id} is rolling out gradually (${next.canaryPercent}%)`);
    return;
  }
  emit(id, "deploy", next.worker === true ? "The worker keeps running; stopping the previous version" : `Health check passed (HTTP ${results[0].status}); switching traffic`);
  running.set(slot, { containers: names, port: next.port, healthPath: next.healthPath, domains: next.domains, rolloutId: id, routing: next.routing });
  liveRollout.set(slot, id);
  try { await routeCaddy(); } catch (e) { log(`routing failed: ${e.message}`); }
  if (next.domains.length) emit(id, "deploy", `Serving at ${next.domains.map((d) => `https://${d}`).join(", ")}`);
  await report([{ rolloutId: id, status: "healthy", logTail: await logTail(names[0]), ...(builtImageId ? { builtImageId } : {}) }]);
  for (const c of await slotContainers(slot)) {
    if (c.Labels?.["v19.hosting.job"]) continue;
    if (!names.some((n) => (c.Names || []).includes(`/${n}`))) { await removeContainer(c.Id); emit(id, "deploy", `Stopped the previous version (${(c.Names?.[0] ?? c.Id).replace(/^\//, "")})`); }
  }
  log(`${slot}: now running ${id} (${count} cop${count === 1 ? "y" : "ies"})`);
}

// ---------- watched app logs ----------

const logSince = new Map(); // rolloutId -> unix seconds
async function streamAppLogs(slot, current) {
  const r = running.get(slot);
  if (!r || r.rolloutId !== current.rolloutId) return;
  const since = logSince.get(current.rolloutId) ?? Math.floor(Date.now() / 1000) - 60;
  const res = await docker("GET", `/containers/${r.containers[0]}/logs?stdout=1&stderr=1&timestamps=1&since=${since}&tail=300`, undefined, { raw: true }).catch(() => null);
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

// ---------- scaling: keep the current version at the right number of copies and limits ----------

const lastScale = new Map(); // slot -> "instances|limits" V19 last asked for
const agentStartedAt = Date.now();
const liveRollout = new Map(); // slot -> the rollout this agent last switched traffic to


async function reconcile(slot, current) {
  // V19 hasn't recorded a switch this agent already made (its report is late): never bring the old version back.
  if (liveRollout.has(slot) && liveRollout.get(slot) !== current.rolloutId) return;
  const count = instancesOf(current), limits = limitsOf(current);
  const all = (await slotContainers(slot)).filter((c) => c.Labels?.["v19.hosting.rollout"] === current.rolloutId);
  const copies = all.map((c) => ({ id: c.Id, name: (c.Names?.[0] ?? "").replace(/^\//, ""), index: Number(c.Labels?.["v19.hosting.index"] ?? 0) || 0, limits: c.Labels?.["v19.hosting.limits"] ?? NO_LIMITS, state: String(c.State ?? "unknown"), up: c.State === "running" || c.State === "restarting" }));
  const keep = [], start = [];
  for (let i = 0; i < count; i++) {
    const ok = copies.find((c) => c.index === i && c.up && c.limits === limits.label);
    if (ok) keep.push(ok.name); else start.push(i);
    // A copy that exists with the right limits but isn't running (paused, exited, dead) is replaced; say so.
    const stuck = !ok && copies.find((c) => c.index === i && !c.up && c.limits === limits.label);
    if (stuck) { events.push({ slot, rolloutId: current.rolloutId, kind: "restarted", detail: `copy ${i + 1} was ${stuck.state}; V19 started a fresh one` }); log(`${slot}: copy ${i + 1} was ${stuck.state}; starting a fresh one`); }
  }
  const extra = copies.filter((c) => !keep.includes(c.name));
  if (!start.length && !extra.length) {
    const r = running.get(slot);
    if (!r || r.rolloutId !== current.rolloutId || r.containers.join() !== keep.join() || r.domains.join() !== current.domains.join() || JSON.stringify(r.routing ?? null) !== JSON.stringify(current.routing ?? null)) setLive(slot, { containers: keep, port: current.port, healthPath: current.healthPath, domains: current.domains, rolloutId: current.rolloutId, routing: current.routing });
    lastScale.set(slot, `${count}|${limits.label}`);
    return;
  }
  // Start what is missing, health-checked, before anything is taken away: the app keeps serving throughout.
  // With a persistent disk the old copy goes first, so two copies never write to the disk at once.
  const diskFirst = Boolean(diskOf(slot, current)) && start.length > 0;
  if (diskFirst) for (const c of extra) await removeContainer(c.id);
  const image = current.image;
  if (!copies.length) { try { await pull(image); } catch (e) { log(`${slot}: could not get the current image again: ${e.message}`); return; } }
  for (const i of start) {
    let name;
    try { name = await startContainer(slot, current, image, i); } catch (e) { log(`${slot}: could not start copy ${i + 1}: ${e.message}`); continue; }
    const h = await healthy(name, current);
    if (!h.ok) { log(`${slot}: copy ${i + 1} failed its health check (${h.reason})`); await removeContainer(name); continue; }
    keep.push(name);
  }
  setLive(slot, { containers: keep, port: current.port, healthPath: current.healthPath, domains: current.domains, rolloutId: current.rolloutId, routing: current.routing });
  await routeCaddy().catch((e) => log(`routing failed: ${e.message}`));
  if (!diskFirst) for (const c of extra) await removeContainer(c.id);
  const before = lastScale.get(slot);
  const [prevCount, prevLimits] = before ? before.split("|") : [String(copies.filter((c) => c.up).length), copies[0]?.limits ?? NO_LIMITS];
  if (before !== undefined || copies.length) {
    if (Number(prevCount) !== keep.length && copies.length) events.push({ slot, rolloutId: current.rolloutId, kind: "scaled", detail: `from ${prevCount} to ${keep.length} cop${keep.length === 1 ? "y" : "ies"}` });
    if (prevLimits !== limits.label && copies.length) events.push({ slot, rolloutId: current.rolloutId, kind: "limits_applied", detail: limits.label });
  }
  if (!copies.length) log(`${slot}: started the current version again (${keep.length} cop${keep.length === 1 ? "y" : "ies"})`);
  lastScale.set(slot, `${count}|${limits.label}`);
}

// ---------- gradual rollouts ----------

const dropping = new Set(); // copies being stopped in the background
function dropAfter(names) {
  for (const n of names) dropping.add(n);
  (async () => { for (const n of names) { await removeContainer(n); dropping.delete(n); } })().catch(() => undefined);
}

/**
 * Follow V19's gradual rollout for a slot: route the canary's share, adopt its copies again after a restart,
 * and when it is gone either promote it (it became current: its copies take everything, the old ones stop) or
 * roll it back (all traffic back on the live version, its copies stop).
 */
async function tendCanary(slot, s) {
  const r = running.get(slot);
  const want = s.canary && valid(slot, s.canary) && s.canary.canaryPercent ? s.canary : null;
  if (r?.canary && (!want || want.rolloutId !== r.canary.rolloutId)) {
    const c = r.canary;
    if (s.current && s.current.rolloutId === c.rolloutId) {
      running.set(slot, { containers: c.containers, port: c.port, healthPath: c.healthPath, domains: s.current.domains, rolloutId: c.rolloutId, routing: s.current.routing });
      liveRollout.set(slot, c.rolloutId);
      await routeCaddy().catch((e) => log(`routing failed: ${e.message}`));
      emit(c.rolloutId, "deploy", "Promoted: the new version now serves all traffic; stopping the previous version");
      log(`${slot}: promoted ${c.rolloutId}`);
      dropAfter(r.containers);
    } else {
      const { canary: _gone, ...live } = r;
      running.set(slot, live);
      await routeCaddy().catch((e) => log(`routing failed: ${e.message}`));
      emit(c.rolloutId, "deploy", "Rolled back: all traffic is back on the live version; stopping the new version");
      log(`${slot}: rolled back ${c.rolloutId}`);
      dropAfter(c.containers);
    }
  }
  if (!want) return;
  const live = running.get(slot);
  if (!live || !live.containers.length) return; // the live version is adopted first (after a restart)
  if (live.canary?.rolloutId === want.rolloutId) {
    if (live.canary.percent !== want.canaryPercent) {
      running.set(slot, { ...live, canary: { ...live.canary, percent: want.canaryPercent } });
      await routeCaddy().catch((e) => log(`routing failed: ${e.message}`));
      emit(want.rolloutId, "deploy", `Next step: ${want.canaryPercent}% of traffic now goes to the new version`);
      log(`${slot}: canary ${want.rolloutId} at ${want.canaryPercent}%`);
    }
    return;
  }
  // After a restart: adopt the canary's running copies again, or start them (health-checked) if they are gone.
  const mine = (await slotContainers(slot)).filter((c) => c.Labels?.["v19.hosting.rollout"] === want.rolloutId && c.State === "running").map((c) => (c.Names?.[0] ?? "").replace(/^\//, "")).filter(Boolean);
  let names = mine;
  if (!names.length) {
    try { await pull(want.image); } catch (e) { log(`${slot}: could not get the canary image again: ${e.message}`); return; }
    names = [];
    for (let i = 0; i < instancesOf(want); i++) {
      let name;
      try { name = await startContainer(slot, want, want.image, i); } catch (e) { log(`${slot}: could not start a canary copy: ${e.message}`); continue; }
      const h = await healthy(name, want);
      if (h.ok) names.push(name); else { log(`${slot}: canary copy failed its health check (${h.reason})`); await removeContainer(name); }
    }
    if (!names.length) return;
  }
  const now = running.get(slot);
  if (!now) return;
  running.set(slot, { ...now, canary: { containers: names, rolloutId: want.rolloutId, percent: want.canaryPercent, port: want.port, healthPath: want.healthPath } });
  await routeCaddy().catch((e) => log(`routing failed: ${e.message}`));
  log(`${slot}: canary ${want.rolloutId} serving ${want.canaryPercent}% again`);
}

/** Once a minute per slot, stop leftover copies of versions that are neither live nor rolling out (jobs aside). */
const tidiedAt = new Map();
async function tidy(slot, s) {
  if (Date.now() - (tidiedAt.get(slot) ?? 0) < 60_000) return;
  tidiedAt.set(slot, Date.now());
  const r = running.get(slot);
  const keep = new Set([s.current?.rolloutId, s.canary?.rolloutId, s.next?.rolloutId, liveRollout.get(slot), r?.rolloutId, r?.canary?.rolloutId].filter(Boolean));
  for (const c of await slotContainers(slot)) {
    if (c.Labels?.["v19.hosting.job"]) continue;
    const id = c.Labels?.["v19.hosting.rollout"];
    const name = (c.Names?.[0] ?? "").replace(/^\//, "");
    if (id && !keep.has(id) && !dropping.has(name)) { await removeContainer(c.Id); log(`${slot}: stopped a leftover copy of ${id}`); }
  }
}

// ---------- runtime events, uptime probe, traffic ----------

const events = []; // { slot, rolloutId, kind, detail } waiting to be reported
const restarts = new Map(); // container -> restart count last seen
const probeState = new Map(); // slot -> consecutive failed probes

async function inspectCopies() {
  for (const [slot, r] of running) {
    for (const name of r.containers) {
      const info = (await docker("GET", `/containers/${name}/json`).catch(() => null))?.json;
      const st = info?.State;
      if (!st) continue;
      const count = info.RestartCount ?? 0;
      const prev = restarts.get(name);
      if (prev !== undefined && count > prev) {
        events.push({ slot, rolloutId: r.rolloutId, kind: st.OOMKilled ? "out_of_memory" : "crashed", detail: `${name.replace(/^v19-/, "")} stopped unexpectedly${st.ExitCode ? ` (exit code ${st.ExitCode})` : ""}; Docker restarted it (${count} restart${count === 1 ? "" : "s"} so far)` });
      }
      restarts.set(name, count);
    }
  }
}

async function probe(slot, r) {
  if (workerSlots.has(slot)) {
    for (const name of r.containers) {
      const st = (await docker("GET", `/containers/${name}/json`).catch(() => null))?.json?.State;
      if (!st?.Running) return { ok: false, ms: null, status: null };
    }
    return { ok: true, ms: null, status: null };
  }
  const started = Date.now();
  try {
    const res = await fetch(`http://${r.containers[0]}:${r.port}${r.healthPath || "/"}`, { signal: AbortSignal.timeout(10_000), redirect: "manual" });
    const ok = res.status < 400, ms = Date.now() - started;
    await res.body?.cancel().catch(() => undefined);
    return { ok, ms, status: res.status };
  } catch { return { ok: false, ms: null, status: null }; }
}

const accessOffsets = new Map(); // slot -> { ino, offset }
const analyticsOut = []; // this minute's analytics, filled by traffic()
const MAX_READ = 20 * 1024 * 1024;
const ID_SEGMENT = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|[A-Za-z0-9_-]{24,})$/i;
function normalPath(uri) {
  const p = String(uri || "/").split("?")[0].split("#")[0] || "/";
  return p.split("/").map((seg) => (seg && ID_SEGMENT.test(seg) ? ":id" : seg)).join("/").slice(0, 120) || "/";
}
function pct(sorted, q) { return sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]) : null; }

function readAccess(slot) {
  const file = path.join(ACCESS_DIR, `${slot}.log`);
  let st; try { st = fs.statSync(file); } catch { return []; }
  const prev = accessOffsets.get(slot);
  // First sight of a file: start from its end, so old lines are not counted as this minute's traffic.
  let offset = !prev ? st.size : prev.ino !== st.ino || st.size < prev.offset ? 0 : prev.offset;
  if (st.size - offset > MAX_READ) offset = st.size - MAX_READ;
  const len = st.size - offset;
  accessOffsets.set(slot, { ino: st.ino, offset: st.size });
  if (len <= 0) return [];
  const buf = Buffer.alloc(len);
  const fd = fs.openSync(file, "r");
  try { fs.readSync(fd, buf, 0, len, offset); } finally { fs.closeSync(fd); }
  const out = [];
  for (const line of buf.toString("utf8").split("\n")) {
    if (!line) continue;
    try {
      const j = JSON.parse(line);
      if (!j || typeof j.status !== "number") continue;
      const h = j.request?.headers || {};
      const first = (k) => (Array.isArray(h[k]) ? String(h[k][0] ?? "") : "");
      out.push({ at: Number.isFinite(Number(j.ts)) ? Math.round(Number(j.ts) * 1000) : Date.now(), status: j.status, ms: Number(j.duration) * 1000, size: Number(j.size) || 0, method: String(j.request?.method || "GET").toUpperCase(), path: normalPath(j.request?.uri),
        ua: first("User-Agent").slice(0, 400), accept: first("Accept").slice(0, 200), referer: first("Referer").slice(0, 500), host: String(j.request?.host || "").toLowerCase().split(":")[0], ip: String(j.request?.client_ip || j.request?.remote_ip || ""), upstream: String(j.upstream || "").split(":")[0], rule: typeof j.v19_rule === "string" && FW_ID_RE.test(j.v19_rule) ? j.v19_rule : null });
    } catch { /* partial line */ }
  }
  return out;
}

// ---------- web analytics ----------

const BOT_RE = /bot|crawl|spider|slurp|curl|wget|python|httpclient|http-client|okhttp|go-http|java\/|axios|node-fetch|undici|headless|lighthouse|monitor|uptime|pingdom|preview|facebookexternalhit|embedly|whatsapp|scan/i;
let salt = { day: "", value: "" };
const seen = new Map(); // slot -> Set of visitor hashes seen today
function daySalt() {
  const day = new Date().toISOString().slice(0, 10);
  if (salt.day !== day) { salt = { day, value: crypto.randomBytes(16).toString("hex") }; seen.clear(); }
  return salt.value;
}
function deviceOf(ua) { return /iPad|Tablet|Android(?!.*Mobile)/i.test(ua) ? "tablet" : /Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/i.test(ua) ? "mobile" : "desktop"; }
function browserOf(ua) {
  if (/Edg\//.test(ua)) return "Edge";
  if (/OPR\/|Opera/.test(ua)) return "Opera";
  if (/SamsungBrowser/.test(ua)) return "Samsung Internet";
  if (/Firefox\/|FxiOS/.test(ua)) return "Firefox";
  if (/Chrome\/|CriOS/.test(ua)) return "Chrome";
  if (/Safari\//.test(ua)) return "Safari";
  return "Other";
}
function osOf(ua) {
  if (/Windows/.test(ua)) return "Windows";
  if (/iPhone|iPad|iPod/.test(ua)) return "iOS";
  if (/Android/.test(ua)) return "Android";
  if (/CrOS/.test(ua)) return "ChromeOS";
  if (/Mac OS X|Macintosh/.test(ua)) return "macOS";
  if (/Linux/.test(ua)) return "Linux";
  return "Other";
}
function referrerHost(ref, ownHost) {
  try { const h = new URL(ref).hostname.toLowerCase(); return h && h !== ownHost && /^[a-z0-9.-]{1,253}$/.test(h) ? h.replace(/^www\./, "") : null; } catch { return null; }
}
const bump = (m, k, n = 1) => m.set(k, (m.get(k) ?? 0) + n);
const top = (m, key, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, count]) => ({ [key]: k, count }));
function analyticsOf(slot, lines) {
  const s = daySalt();
  if (!seen.has(slot)) seen.set(slot, new Set());
  const known = seen.get(slot);
  let pageViews = 0, visitors = 0;
  const pages = new Map(), refs = new Map(), devices = new Map(), browsers = new Map(), oses = new Map();
  for (const l of lines) {
    if (l.method !== "GET" || !(l.status >= 200 && l.status < 300 || l.status === 304) || !/text\/html/i.test(l.accept) || !l.ua || BOT_RE.test(l.ua)) continue;
    pageViews++;
    const v = crypto.createHash("sha256").update(`${s}|${l.ip}|${l.ua}`).digest("base64url").slice(0, 22);
    if (!known.has(v)) { known.add(v); visitors++; }
    bump(pages, l.path);
    const ref = referrerHost(l.referer, l.host);
    if (ref) bump(refs, ref);
    bump(devices, deviceOf(l.ua)); bump(browsers, browserOf(l.ua)); bump(oses, osOf(l.ua));
  }
  if (known.size > 200_000) known.clear(); // bounded memory; a very busy day may count some visitors twice
  if (!pageViews) return null;
  return { slot, pageViews, visitors, topPages: top(pages, "path", 20), referrers: top(refs, "host", 20), devices: Object.fromEntries(devices), browsers: Object.fromEntries(browsers), os: Object.fromEntries(oses) };
}

// Which requests of this minute go into the request log: all errors and slow ones (capped), plus a small sample.
const LOG_CAPS = { error: 30, client: 10, slow: 10, sample: 10 };
const SLOW_MS = 1000;
function requestLog(lines) {
  const picked = { error: [], client: [], slow: [], sample: [] };
  let rest = 0;
  for (const l of lines) {
    const kind = l.status >= 500 ? "error" : l.status >= 400 ? "client" : Number.isFinite(l.ms) && l.ms >= SLOW_MS ? "slow" : "sample";
    if (kind !== "sample") { if (picked[kind].length < LOG_CAPS[kind]) picked[kind].push(l); continue; }
    // Reservoir sampling: every ordinary request has the same chance of being kept.
    rest++;
    if (picked.sample.length < LOG_CAPS.sample) picked.sample.push(l);
    else { const i = Math.floor(Math.random() * rest); if (i < LOG_CAPS.sample) picked.sample[i] = l; }
  }
  return Object.entries(picked).flatMap(([kind, list]) => list.map((l) => ({ at: l.at, method: l.method, path: l.path, status: l.status, ms: Number.isFinite(l.ms) ? Math.round(l.ms) : null, bytes: l.size, kind })));
}

// What the live version printed this minute, for the runtime log: Docker's timestamp per line, errors kept first.
const RUNTIME_CAP = 60;
const runtimeSince = new Map(); // rolloutId|container -> ms of the newest line already reported
const slotMask = new Map(); // slot -> masks the current version's V19 Secrets
function levelOf(text, stderr) {
  if (/\b(fatal|panic|error|exception|unhandled|uncaught|traceback)\b/i.test(text) || /"level":\s*"?(error|fatal|50|60)\b/i.test(text)) return "error";
  if (/\bwarn(ing)?\b/i.test(text) || /"level":\s*"?(warn|40)\b/i.test(text)) return "warn";
  return stderr && /\b(err|failed|denied|refused|timeout)\b/i.test(text) ? "warn" : "info";
}
function frames(buf) {
  const out = [];
  for (let i = 0; i + 8 <= buf.length;) {
    const size = buf.readUInt32BE(i + 4);
    if (buf[i] > 2 || i + 8 + size > buf.length) { out.push({ text: buf.subarray(i).toString("utf8"), stderr: false }); break; }
    out.push({ text: buf.subarray(i + 8, i + 8 + size).toString("utf8"), stderr: buf[i] === 2 }); i += 8 + size;
  }
  return out;
}
async function runtimeLog(slot, r) {
  const lines = [];
  const mask = slotMask.get(slot) ?? ((l) => l);
  for (const [copy, name] of r.containers.entries()) {
    const key = `${r.rolloutId}|${name}`;
    const since = runtimeSince.get(key) ?? Date.now() - 60_000;
    const res = await docker("GET", `/containers/${name}/logs?stdout=1&stderr=1&timestamps=1&since=${(since / 1000).toFixed(3)}&tail=2000`, undefined, { raw: true }).catch(() => null);
    if (!res || res.status >= 300) continue;
    let newest = since;
    for (const f of frames(res.body)) {
      for (const line of f.text.replace(/\r/g, "").split("\n")) {
        const m = /^(\d{4}-\d{2}-\d{2}T[0-9:.]+Z) (.*)$/.exec(line);
        if (!m || !m[2].trim()) continue;
        const at = Date.parse(m[1]);
        if (!(at > since)) continue;
        newest = Math.max(newest, at);
        const text = mask(m[2]).slice(0, 1000);
        lines.push({ at, level: levelOf(text, f.stderr), text, copy: copy + 1 });
      }
    }
    runtimeSince.set(key, newest);
  }
  if (runtimeSince.size > 500) for (const k of [...runtimeSince.keys()].slice(0, runtimeSince.size - 500)) runtimeSince.delete(k);
  const rank = { error: 0, warn: 1, info: 2 };
  const kept = lines.length <= RUNTIME_CAP ? lines : [...lines].sort((a, b) => rank[a.level] - rank[b.level] || a.at - b.at).slice(0, RUNTIME_CAP);
  return { rolloutId: r.rolloutId, lines: kept.sort((a, b) => a.at - b.at), dropped: lines.length - kept.length };
}

async function traffic() {
  const out = [];
  analyticsOut.length = 0;
  for (const [slot, r] of running) {
    const lines = readAccess(slot);
    const a = analyticsOf(slot, lines);
    if (a) analyticsOut.push(a);
    const ms = lines.map((l) => l.ms).filter(Number.isFinite).sort((a, b) => a - b);
    const byPath = new Map();
    for (const l of lines) {
      const key = `${l.method} ${l.path}`;
      const e = byPath.get(key) ?? { method: l.method, path: l.path, count: 0, errors: 0, ms: [] };
      e.count++; if (l.status >= 500) e.errors++; if (Number.isFinite(l.ms)) e.ms.push(l.ms);
      byPath.set(key, e);
    }
    const topPaths = [...byPath.values()].sort((a, b) => b.count - a.count).slice(0, 5).map((e) => ({ method: e.method, path: e.path, count: e.count, errors: e.errors, p95Ms: pct(e.ms.sort((a, b) => a - b), 0.95) }));
    const p = r.containers.length ? await probe(slot, r) : { ok: false, ms: null };
    const failed = p.ok ? 0 : (probeState.get(slot) ?? 0) + 1;
    if (failed === 2) events.push({ slot, rolloutId: r.rolloutId, kind: "down", detail: `${r.healthPath || "/"} did not answer for 2 minutes in a row` });
    if (p.ok && (probeState.get(slot) ?? 0) >= 2) events.push({ slot, rolloutId: r.rolloutId, kind: "up", detail: `${r.healthPath || "/"} answers again` });
    probeState.set(slot, failed);
    const count = (lo, hi) => lines.filter((l) => l.status >= lo && l.status < hi).length;
    // A gradual rollout: compare the versions by which copy answered (requests the proxy answered itself, like
    // redirects or a password prompt, belong to neither).
    let versions;
    if (r.canary && r.canary.containers.length) {
      const stat = (names) => {
        const mine = lines.filter((l) => names.includes(l.upstream));
        const t = mine.map((l) => l.ms).filter(Number.isFinite).sort((a, b) => a - b);
        return { requests: mine.length, errors: mine.filter((l) => l.status >= 500).length, p95Ms: pct(t, 0.95) };
      };
      const cp = await probe(slot, { containers: r.canary.containers, port: r.canary.port, healthPath: r.canary.healthPath });
      versions = [{ rolloutId: r.rolloutId, role: "stable", ...stat(r.containers), probeOk: p.ok }, { rolloutId: r.canary.rolloutId, role: "canary", ...stat(r.canary.containers), probeOk: cp.ok }];
    }
    const firewallHits = {};
    for (const l of lines) if (l.rule) firewallHits[l.rule] = (firewallHits[l.rule] ?? 0) + 1;
    for (const [id, n] of takeLimitHits(slot)) firewallHits[id] = (firewallHits[id] ?? 0) + n;
    out.push({ slot, ...(versions ? { versions } : {}), ...(Object.keys(firewallHits).length ? { firewallHits } : {}), requests: lines.length, status2xx: count(200, 300), status3xx: count(300, 400), status4xx: count(400, 500), status5xx: count(500, 600), p50Ms: pct(ms, 0.5), p95Ms: pct(ms, 0.95), p99Ms: pct(ms, 0.99), bytesOut: lines.reduce((a, l) => a + l.size, 0), topPaths, requestLog: requestLog(lines), runtimeLog: r.containers.length ? await runtimeLog(slot, r).catch(() => undefined) : undefined, probeOk: p.ok, probeMs: p.ms });
  }
  return out;
}

// ---------- scheduled jobs ----------

function cronField(text, lo, hi) {
  const set = new Set();
  for (const item of text.split(",")) {
    const m = /^(\*|(\d{1,2})(?:-(\d{1,2}))?)(?:\/(\d{1,2}))?$/.exec(item);
    if (!m) return null;
    let a = lo, b = hi;
    if (m[2] !== undefined) { a = Number(m[2]); b = m[3] !== undefined ? Number(m[3]) : (m[4] !== undefined ? hi : a); }
    const step = m[4] !== undefined ? Number(m[4]) : 1;
    if (step < 1 || a < lo || b > hi || a > b) return null;
    for (let v = a; v <= b; v += step) set.add(v);
  }
  return set;
}
function cronDue(expr, at) {
  const f = String(expr).trim().split(/\s+/);
  if (f.length !== 5) return false;
  const [mi, ho, dom, mon, dow] = [cronField(f[0], 0, 59), cronField(f[1], 0, 23), cronField(f[2], 1, 31), cronField(f[3], 1, 12), cronField(f[4], 0, 7)];
  if (!mi || !ho || !dom || !mon || !dow) return false;
  if (dow.delete(7)) dow.add(0);
  if (!mi.has(at.getUTCMinutes()) || !ho.has(at.getUTCHours()) || !mon.has(at.getUTCMonth() + 1)) return false;
  const d = dom.has(at.getUTCDate()), w = dow.has(at.getUTCDay());
  return f[2] !== "*" && f[4] !== "*" ? d || w : d && w;
}

const jobsRunning = new Set(); // "slot/name"
const jobsStarted = new Set(); // runIds of manual runs already started
// Last minute each scheduled job started, kept on disk so a restart never runs the same minute twice.
const JOB_MINUTES_FILE = path.join(DATA, "job-minutes.json");
let jobMinutes = null;
function lastJobMinutes() {
  if (!jobMinutes) {
    try { jobMinutes = JSON.parse(fs.readFileSync(JOB_MINUTES_FILE, "utf8")) ?? {}; } catch { jobMinutes = {}; }
  }
  return jobMinutes;
}
function markJobMinute(key, minute) {
  const all = lastJobMinutes();
  all[key] = minute;
  for (const k of Object.keys(all)) if (minute - all[k] > 60 * 24 * 40) delete all[k];
  try { fs.writeFileSync(JOB_MINUTES_FILE, JSON.stringify(all), { mode: 0o600 }); } catch { /* best-effort */ }
}
const JOB_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

async function runJob(slot, current, job, runId) {
  const key = `${slot}/${job.name}`;
  if (jobsRunning.has(key)) return;
  jobsRunning.add(key);
  const startedAt = new Date().toISOString();
  const base = { slot, name: job.name, ...(runId ? { runId } : {}), startedAt };
  const name = `v19-job-${slot}-${job.name}-${Date.now().toString(36)}`.slice(0, 120);
  try {
    const limits = limitsOf(current);
    const created = await docker("POST", `/containers/create?name=${name}`, {
      Image: current.image, Env: envFor(slot, current), Cmd: ["sh", "-c", job.command],
      Labels: { "v19.hosting.job": slot, "v19.hosting.job-name": job.name },
      HostConfig: { NetworkMode: (await networkSpec(current, { alias: false })).net, LogConfig: { Type: "json-file", Config: { "max-size": "5m", "max-file": "1" } }, ...resources(limits), ...await diskMounts(slot, current) },
    });
    if (created.status !== 201) throw new Error(`create failed: ${created.json?.message ?? created.status}`);
    const started = await docker("POST", `/containers/${created.json.Id}/start`);
    if (started.status !== 204 && started.status !== 304) throw new Error(`start failed: ${started.json?.message ?? started.status}`);
    log(`${slot}: job ${job.name} started`);
    await report([], { jobs: [{ ...base, status: "running" }] });
    const waited = await docker("POST", `/containers/${created.json.Id}/wait`, undefined, { timeoutMs: JOB_TIMEOUT_MS }).catch(() => null);
    const timedOut = !waited || waited.status !== 200;
    if (timedOut) await docker("POST", `/containers/${created.json.Id}/kill`).catch(() => null);
    const exitCode = timedOut ? null : waited.json?.StatusCode ?? null;
    const tail = await logTail(name);
    await report([], { jobs: [{ ...base, status: exitCode === 0 ? "succeeded" : "failed", exitCode, logTail: timedOut ? `${tail}\nStopped after ${JOB_TIMEOUT_MS / 60000} minutes.` : tail, finishedAt: new Date().toISOString() }] });
    log(`${slot}: job ${job.name} finished (${timedOut ? "timed out" : `exit ${exitCode}`})`);
  } catch (e) {
    await report([], { jobs: [{ ...base, status: "failed", exitCode: null, logTail: String(e.message).slice(0, 500), finishedAt: new Date().toISOString() }] });
  } finally {
    await docker("DELETE", `/containers/${name}?force=1`).catch(() => null);
    jobsRunning.delete(key);
  }
}

function scheduleJobs(s, now) {
  if (!s.current) return;
  if (!Array.isArray(s.jobs)) s = { ...s, jobs: [] };
  const minute = Math.floor(now.getTime() / 60_000);
  for (const job of s.jobs) {
    if (!job || !JOB_NAME.test(job.name) || typeof job.command !== "string") continue;
    const key = `${s.slot}/${job.name}`;
    if (cronDue(job.schedule, now) && lastJobMinutes()[key] !== minute) { markJobMinute(key, minute); runJob(s.slot, s.current, job).catch(() => undefined); }
  }
  for (const req of Array.isArray(s.jobRequests) ? s.jobRequests : []) {
    // A one-off command carries its own command; it runs once in the live version, like a job.
    const job = typeof req.command === "string" && JOB_NAME.test(req.name) ? { name: req.name, command: req.command } : s.jobs.find((j) => j.name === req.name);
    if (!job || jobsStarted.has(req.runId)) continue;
    jobsStarted.add(req.runId);
    runJob(s.slot, s.current, job, req.runId).catch(() => undefined);
  }
  if (jobsStarted.size > 5000) jobsStarted.clear();
}

// ---------- databases ----------

const DB_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const DB_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const BACKUP_FILE_RE = /^[a-z0-9][a-z0-9-]{0,80}\.(dump|rdb)$/;
const DB_TOKEN_RE = /^[mdr]\d{1,14}$/;
const DB_IMAGE = { postgres: "postgres:17-alpine", redis: "redis:7-alpine" };
const dbName = (slug) => `v19-db-${slug}`;
const dbReported = new Map(); // id -> last status reported
const dbBusy = new Set(); // ids with a backup, restore or start in progress
let dbBackupsListedAt = 0;
// Backup and restore tokens already handled, kept on disk so a restart never repeats one.
const DB_TOKENS_FILE = path.join(DATA, "db-tokens.json");
let dbTokens = null;
function dbDone(id, token) {
  if (!dbTokens) { try { dbTokens = JSON.parse(fs.readFileSync(DB_TOKENS_FILE, "utf8")) ?? {}; } catch { dbTokens = {}; } }
  if (token === undefined) return dbTokens[id] ?? [];
  dbTokens[id] = [...(dbTokens[id] ?? []), token].slice(-50);
  try { fs.writeFileSync(DB_TOKENS_FILE, JSON.stringify(dbTokens), { mode: 0o600 }); } catch { /* best-effort */ }
}
const dbReports = []; // waiting to be reported

async function execIn(container, cmd, timeoutMs = 30 * 60_000) {
  const created = await docker("POST", `/containers/${encodeURIComponent(container)}/exec`, { AttachStdout: true, AttachStderr: true, Cmd: cmd });
  if (created.status !== 201) throw new Error(`exec failed: ${created.json?.message ?? created.status}`);
  const run = await docker("POST", `/exec/${created.json.Id}/start`, { Detach: false, Tty: false }, { raw: true, timeoutMs });
  const info = await docker("GET", `/exec/${created.json.Id}/json`);
  return { code: info.json?.ExitCode ?? null, output: demux(run.body).slice(-4000) };
}

async function dbReady(db) {
  const check = db.kind === "postgres" ? ["pg_isready", "-U", "app", "-d", "app", "-h", "127.0.0.1"] : ["sh", "-c", 'redis-cli -a "$REDIS_PASSWORD" --no-auth-warning ping'];
  const r = await execIn(dbName(db.slug), check, 15_000).catch(() => null);
  return Boolean(r && r.code === 0 && (db.kind === "postgres" || /PONG/.test(r.output)));
}

async function createDatabase(db) {
  const name = dbName(db.slug);
  const image = DB_IMAGE[db.kind];
  await pull(image);
  const volumes = [`${name}:${db.kind === "postgres" ? "/var/lib/postgresql/data" : "/data"}`, `${name}-backups:/backups`];
  const spec = db.kind === "postgres"
    ? { Env: ["POSTGRES_USER=app", `POSTGRES_PASSWORD=${db.password}`, "POSTGRES_DB=app"] }
    : { Env: [`REDIS_PASSWORD=${db.password}`], Cmd: ["sh", "-c", 'exec redis-server --requirepass "$REDIS_PASSWORD" --save 60 1 --appendonly no --dir /data'] };
  const created = await docker("POST", `/containers/create?name=${name}`, {
    Image: image, ...spec,
    Labels: { "v19.hosting.database": db.slug, "v19.hosting.database-id": db.id },
    HostConfig: { NetworkMode: NETWORK, RestartPolicy: { Name: "unless-stopped" }, Binds: volumes, LogConfig: { Type: "json-file", Config: { "max-size": "10m", "max-file": "2" } } },
  });
  if (created.status !== 201) throw new Error(`create failed: ${created.json?.message ?? created.status}`.slice(0, 280));
  const started = await docker("POST", `/containers/${created.json.Id}/start`);
  if (started.status !== 204 && started.status !== 304) throw new Error(`start failed: ${started.json?.message ?? started.status}`.slice(0, 280));
}

function reportDb(id, fields) { dbReports.push({ id, ...fields }); }

async function listBackups(db) {
  const r = await execIn(dbName(db.slug), ["sh", "-c", 'for f in /backups/*; do [ -f "$f" ] && echo "$(stat -c "%s %Y" "$f") $(basename "$f")"; done; true'], 30_000);
  return r.output.split("\n").map((l) => /^(\d+) (\d+) (\S+)$/.exec(l.trim())).filter((m) => m && BACKUP_FILE_RE.test(m[3]))
    .map((m) => ({ file: m[3], sizeBytes: Number(m[1]), at: new Date(Number(m[2]) * 1000).toISOString() })).sort((a, b) => b.at.localeCompare(a.at));
}

async function backupDatabase(db) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15).toLowerCase();
  const file = `${db.slug}-${stamp}.${db.kind === "postgres" ? "dump" : "rdb"}`;
  const cmd = db.kind === "postgres"
    ? ["sh", "-c", `pg_dump -U app -d app -Fc -f /backups/${file}.part && mv /backups/${file}.part /backups/${file}`]
    : ["sh", "-c", `redis-cli -a "$REDIS_PASSWORD" --no-auth-warning --rdb /backups/${file}.part >/dev/null && mv /backups/${file}.part /backups/${file}`];
  const r = await execIn(dbName(db.slug), cmd);
  if (r.code !== 0) { await execIn(dbName(db.slug), ["sh", "-c", `rm -f /backups/${file}.part`]).catch(() => null); throw new Error((r.output.trim().split("\n").pop() || `exit ${r.code}`).slice(0, 280)); }
  // Keep the newest `keep` backups.
  const all = await listBackups(db);
  const keep = Math.min(Math.max(Number(db.backup?.keep) || 7, 1), 30);
  const old = all.slice(keep).map((b) => `/backups/${b.file}`);
  if (old.length) await execIn(dbName(db.slug), ["rm", "-f", ...old]).catch(() => null);
  return { file, backups: all.slice(0, keep) };
}

async function restoreDatabase(db, file) {
  if (!BACKUP_FILE_RE.test(file)) throw new Error("not a backup of this database");
  const name = dbName(db.slug);
  if (db.kind === "postgres") {
    const r = await execIn(name, ["pg_restore", "-U", "app", "-d", "app", "--clean", "--if-exists", "--no-owner", `/backups/${file}`]);
    if (r.code !== 0) throw new Error((r.output.trim().split("\n").pop() || `exit ${r.code}`).slice(0, 280));
    return;
  }
  // Redis loads dump.rdb when it starts: put the backup in place, stop without saving, let Docker start it again.
  const copy = await execIn(name, ["cp", `/backups/${file}`, "/data/dump.rdb"]);
  if (copy.code !== 0) throw new Error((copy.output.trim().split("\n").pop() || `exit ${copy.code}`).slice(0, 280));
  // The shutdown ends this exec with the container, so its exit code says nothing; readiness below does.
  await execIn(name, ["sh", "-c", 'redis-cli -a "$REDIS_PASSWORD" --no-auth-warning SHUTDOWN NOSAVE'], 15_000).catch(() => null);
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    const state = (await docker("GET", `/containers/${name}/json`).catch(() => null))?.json?.State;
    if (state && !state.Running && !state.Restarting) await docker("POST", `/containers/${name}/start`).catch(() => null);
    if (await dbReady(db)) return;
  }
  throw new Error("Redis did not come back after the restore");
}

async function removeDatabase(db) {
  const name = dbName(db.slug);
  await removeContainer(name);
  for (const v of [name, `${name}-backups`]) await docker("DELETE", `/volumes/${encodeURIComponent(v)}?force=1`).catch(() => null);
  log(`database ${db.slug}: removed with its data and backups`);
  reportDb(db.id, { status: "removed" });
}

// A database joins only the networks of the environments it serves (V19 sends `networks`). It leaves the old shared
// network once no app container is left there, so previews and other environments can't reach it by name.
async function syncDbNetworks(db, info) {
  if (!Array.isArray(db.networks)) return; // an older V19: leave it where it is
  const wanted = db.networks.filter((n) => typeof n === "string" && NET_RE.test(n));
  const name = dbName(db.slug);
  const on = Object.keys(info?.NetworkSettings?.Networks ?? {});
  for (const net of wanted) {
    if (on.includes(net)) continue;
    await ensureNetwork(net);
    const r = await docker("POST", `/networks/${net}/connect`, { Container: name });
    if (r.status === 200) log(`database ${db.slug}: joined ${net}`);
  }
  for (const net of on) {
    if (NET_RE.test(net) && !wanted.includes(net)) {
      await docker("POST", `/networks/${net}/disconnect`, { Container: name, Force: true }).catch(() => null);
      log(`database ${db.slug}: left ${net}`);
    }
  }
  if (wanted.length && on.includes(NETWORK)) {
    const shared = (await docker("GET", `/networks/${NETWORK}`).catch(() => null))?.json;
    const apps = Object.values(shared?.Containers ?? {}).map((c) => c.Name).filter((n) => n !== CADDY && n !== AGENT_HOST && !n.startsWith("v19-db-"));
    if (!apps.length) {
      await docker("POST", `/networks/${NETWORK}/disconnect`, { Container: name, Force: true }).catch(() => null);
      log(`database ${db.slug}: left the shared ${NETWORK} network (no app uses it any more)`);
    }
  }
}

async function tendDatabase(db) {
  const name = dbName(db.slug);
  const info = (await docker("GET", `/containers/${name}/json`).catch(() => null))?.json;
  const state = info?.State;
  if (!state) {
    log(`database ${db.slug}: creating ${DB_IMAGE[db.kind]}`);
    reportDb(db.id, { status: "starting" });
    try { await createDatabase(db); } catch (e) { reportDb(db.id, { status: "failed", reason: e.message }); dbReported.set(db.id, "failed"); return; }
    dbReported.set(db.id, "starting");
    return;
  }
  if (!state.Running) {
    await docker("POST", `/containers/${name}/start`).catch(() => null);
    return;
  }
  await syncDbNetworks(db, info).catch((e) => log(`database ${db.slug}: networks: ${e.message}`));
  if (dbReported.get(db.id) !== "running") {
    if (!(await dbReady(db))) return;
    dbReported.set(db.id, "running");
    reportDb(db.id, { status: "running", backups: await listBackups(db).catch(() => []) });
    log(`database ${db.slug}: ready`);
  }
  const done = dbDone(db.id);
  if (db.restore && DB_TOKEN_RE.test(db.restore.token) && !done.includes(db.restore.token)) {
    dbDone(db.id, db.restore.token);
    log(`database ${db.slug}: restoring ${db.restore.file}`);
    try { await restoreDatabase(db, db.restore.file); reportDb(db.id, { restore: { token: db.restore.token, ok: true } }); }
    catch (e) { reportDb(db.id, { restore: { token: db.restore.token, ok: false, error: e.message } }); }
    return;
  }
  const token = db.backup?.token;
  if (token && DB_TOKEN_RE.test(token) && !done.includes(token)) {
    dbDone(db.id, token);
    log(`database ${db.slug}: backing up`);
    try { const b = await backupDatabase(db); reportDb(db.id, { backup: { token, ok: true, file: b.file }, backups: b.backups }); }
    catch (e) { reportDb(db.id, { backup: { token, ok: false, error: e.message } }); }
  }
}

async function tendDatabases(desired) {
  const list = Array.isArray(desired.databases) ? desired.databases.filter((d) => d && DB_ID_RE.test(d.id) && DB_SLUG_RE.test(d.slug) && DB_IMAGE[d.kind] && typeof d.password === "string" && d.password.length >= 16) : [];
  const gone = Array.isArray(desired.removeDatabases) ? desired.removeDatabases.filter((d) => d && DB_ID_RE.test(d.id) && DB_SLUG_RE.test(d.slug)) : [];
  for (const db of gone) {
    if (dbBusy.has(db.id)) continue;
    dbBusy.add(db.id);
    removeDatabase(db).catch((e) => log(`database ${db.slug}: ${e.message}`)).finally(() => dbBusy.delete(db.id));
  }
  for (const db of list) {
    if (dbBusy.has(db.id)) continue;
    dbBusy.add(db.id);
    tendDatabase(db).catch((e) => log(`database ${db.slug}: ${e.message}`)).finally(() => dbBusy.delete(db.id));
  }
  // Every 10 minutes, the backups on disk (so V19 shows what is really there).
  if (Date.now() - dbBackupsListedAt > 10 * 60_000) {
    dbBackupsListedAt = Date.now();
    for (const db of list) if (dbReported.get(db.id) === "running" && !dbBusy.has(db.id)) reportDb(db.id, { backups: await listBackups(db).catch(() => []) });
  }
}

// ---------- V19 Runner: test jobs ----------
//
// When V19 says this server runs test jobs (desired.ci.enabled), the agent claims one job at a time. For a job it:
//   pulls the pinned Node.js image (official Debian images only, checked again here) -> asks V19 for a short-lived
//   GitHub download link to the exact commit -> creates a container on its own network (v19-ci, not the hosting
//   network on bridge v19ci0, so jobs can't reach Caddy's admin API or databases; install.sh blocks the cloud
//   metadata address from that bridge) with CPU, memory and process limits, all
//   capabilities dropped but the few needed to hand /work to uid 1000, and no-new-privileges -> copies the
//   commit in -> runs every step as uid 1000 with its timeout -> streams the log to V19 every 3 seconds -> reports
//   the outcome -> removes the container. The Docker socket, this agent's credential and any secret are never
//   given to a job. Only V19 decides which commits run (same-repository pull requests and default-branch pushes).

const CI_NETWORK = "v19-ci";
const CI_CACHE_VOLUME = "v19-ci-cache";
const CI_IMAGE_RE = /^node:(?:\d{1,2}(?:\.\d{1,3}){0,2}|lts|current)(?:-(?:bookworm|bullseye|trixie)(?:-slim)?)?(?:@sha256:[0-9a-f]{64})?$/;
const CI_MAX_SOURCE_BYTES = 300 * 1024 * 1024;
const CI_JOB_RE = /^[A-Za-z0-9_-]{1,64}$/;
const CI_PACKAGE_RE = /^[a-z0-9][a-z0-9+.-]{1,62}$/;
// Colour and cursor codes from the job's terminal; logs are shown as plain text.
const ANSI_RE = /\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const CI_SCRIPT = [
  'set -u',
  'set -- /tmp/*/',
  'if [ "$#" -ne 1 ] || [ ! -d "$1" ]; then echo "##v19 the commit could not be unpacked"; exit 90; fi',
  'mv "$1" /work && chown -R 1000:1000 /work && mkdir -p /cache/npm || { echo "##v19 could not prepare /work"; exit 91; }',
  '[ "$(stat -c %u /cache/npm)" = 1000 ] || chown -R 1000:1000 /cache || { echo "##v19 could not prepare the cache"; exit 91; }',
  // Packages the pipeline lists (names checked by V19 and again here) install as root before any repository code.
  'if [ -n "${PACKAGES:-}" ]; then',
  '  echo "##v19 installing $PACKAGES"',
  '  export DEBIAN_FRONTEND=noninteractive',
  '  { apt-get update -qq && apt-get install -y -qq --no-install-recommends $PACKAGES >/dev/null; } || { echo "##v19 the packages could not be installed"; exit 92; }',
  'fi',
  'i=0',
  'while [ "$i" -lt "$STEP_COUNT" ]; do',
  '  eval "run=\\$STEP_$i"; eval "minutes=\\$STEP_TIMEOUT_$i"',
  '  echo "##v19-step $i start"',
  '  STEP_RUN="$run" setpriv --reuid=1000 --regid=1000 --clear-groups -- timeout -k 10 "${minutes}m" sh -c \'cd /work && eval "$STEP_RUN"\'',
  '  rc=$?',
  '  echo "##v19-step $i end $rc"',
  '  [ "$rc" -eq 0 ] || exit "$rc"',
  '  i=$((i + 1))',
  'done',
].join("\n");

let ciConfig = { enabled: false, cpus: 2, memoryMb: 10240 };
let ciBusy = false;

async function ensureCiNetwork() {
  const found = await docker("GET", `/networks/${CI_NETWORK}`);
  if (found.status === 200) return;
  const made = await docker("POST", "/networks/create", { Name: CI_NETWORK, Driver: "bridge", CheckDuplicate: true, Labels: { "v19.ci": "1" }, Options: { "com.docker.network.bridge.name": "v19ci0" } });
  if (made.status !== 201 && made.status !== 409) throw new Error(`could not create the ${CI_NETWORK} network (${made.status})`);
}

// V19 Secrets arrive as [ENV_KEY, value] pairs. They go into the container's environment and are masked in every
// log line sent back to V19, so a step that prints one shows *** instead.
function secretPairs(list) {
  return (Array.isArray(list) ? list : []).filter((p) => Array.isArray(p) && /^[A-Z_][A-Z0-9_]{0,63}$/.test(p[0]) && typeof p[1] === "string").slice(0, 50);
}
function masker(pairs) {
  const values = pairs.map((p) => p[1]).filter((v) => v.length >= 4).sort((a, b) => b.length - a.length);
  return (line) => { let out = line; for (const v of values) out = out.split(v).join("***"); return out; };
}

async function runCiJob(job) {
  const id = job.jobId;
  const pipeline = job.pipeline;
  const steps = pipeline.steps.map((s) => ({ status: "skipped", durationMs: null }));
  let pending = "";
  let cancelled = false, timedOut = false;
  let stepIndex = -1, stepStartedAt = 0;
  const secrets = secretPairs(job.secrets);
  const mask = masker(secrets);
  const say = (line) => { pending += `${mask(line)}\n`; };
  const send = async (done) => {
    const text = pending; pending = "";
    const answer = await v19("POST", "/api/hosting/agent/ci/report", { jobId: id, log: text, steps: steps.slice(0, Math.max(0, stepIndex + 1)), ...(done ? { done } : {}) }, CRED).catch((e) => { pending = text + pending; log(`test job ${id}: report failed (${e.message})`); return { error: e.message }; });
    return answer;
  };
  const containerName = `v19-ci-${id.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40)}`;
  let containerId = null;
  const finish = async (status, exitCode, reason) => {
    if (containerId) await docker("DELETE", `/containers/${containerId}?force=1&v=1`).catch(() => undefined);
    for (let attempt = 0; attempt < 5; attempt++) {
      const answer = await send({ status, exitCode, reason });
      if (!answer?.error || /job_not_found/.test(answer.error)) break;
      await sleep(2000 * (attempt + 1));
    }
    log(`test job ${id}: ${status}`);
  };
  try {
    if (!CI_JOB_RE.test(id) || !Array.isArray(pipeline?.steps) || !pipeline.steps.length || !CI_IMAGE_RE.test(pipeline.image)) return await finish("failed", null, "pipeline_refused_by_runner");
    say(`##v19 V19 Runner ${VERSION} on ${os.arch()} · ${ciConfig.cpus} CPU · ${ciConfig.memoryMb} MB · ${pipeline.image}`);
    await ensureCiNetwork();
    const pulledAt = Date.now();
    await pull(pipeline.image);
    say(`##v19 image ready in ${Math.round((Date.now() - pulledAt) / 1000)}s`);
    const { url } = await v19("GET", `/api/hosting/agent/ci/source?job=${encodeURIComponent(id)}`, undefined, CRED);
    if (typeof url !== "string" || !/^https:\/\//.test(url)) return await finish("failed", null, "source_unavailable");
    const downloadedAt = Date.now();
    const res = await fetch(url, { signal: AbortSignal.timeout(180_000) });
    if (!res.ok) return await finish("failed", null, "source_unavailable");
    const gz = Buffer.from(await res.arrayBuffer());
    if (gz.length > CI_MAX_SOURCE_BYTES) return await finish("failed", null, "source_too_large");
    say(`##v19 commit ${job.commitSha.slice(0, 12)} downloaded (${Math.round(gz.length / 1048576)} MB) in ${Math.round((Date.now() - downloadedAt) / 1000)}s`);
    const env = ["CI=true", "SHLVL=1", `V19_JOB=${id}`, "HOME=/home/node", "NPM_CONFIG_CACHE=/cache/npm", "NPM_CONFIG_UPDATE_NOTIFIER=false", `STEP_COUNT=${pipeline.steps.length}`];
    for (const [k, v] of Object.entries(pipeline.env ?? {})) if (/^[A-Z][A-Z0-9_]{0,63}$/.test(k) && typeof v === "string") env.push(`${k}=${v}`);
    for (const [k, v] of secrets) env.push(`${k}=${v}`);
    if (Array.isArray(pipeline.secrets) && pipeline.secrets.length) say(`##v19 V19 Secrets: ${secrets.length ? secrets.map((p) => p[0]).join(", ") : "none given"}${secrets.length < pipeline.secrets.length ? " (pull requests and missing secrets get none)" : ""}`);
    const packages = Array.isArray(pipeline.packages) ? pipeline.packages.filter((p) => typeof p === "string" && CI_PACKAGE_RE.test(p)).slice(0, 20) : [];
    if (packages.length) env.push(`PACKAGES=${packages.join(" ")}`);
    pipeline.steps.forEach((step, i) => { env.push(`STEP_${i}=${step.run}`); env.push(`STEP_TIMEOUT_${i}=${Math.max(1, Math.min(60, Number(step.timeoutMinutes) || 40))}`); });
    await docker("DELETE", `/containers/${containerName}?force=1&v=1`).catch(() => undefined);
    const created = await docker("POST", `/containers/create?name=${containerName}`, {
      Image: pipeline.image, Cmd: ["sh", "-c", CI_SCRIPT], Env: env, Tty: true, WorkingDir: "/", User: "0:0",
      Labels: { "v19.ci.job": id },
      HostConfig: {
        NetworkMode: CI_NETWORK,
        NanoCpus: Math.round(ciConfig.cpus * 1e9),
        Memory: ciConfig.memoryMb * 1048576, MemorySwap: Math.round(ciConfig.memoryMb * 1.25) * 1048576,
        PidsLimit: 4096, ShmSize: 512 * 1048576,
        CapDrop: ["ALL"], CapAdd: ["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETUID", "SETGID"],
        SecurityOpt: ["no-new-privileges"],
        Mounts: [{ Type: "volume", Source: CI_CACHE_VOLUME, Target: "/cache" }],
        LogConfig: { Type: "json-file", Config: { "max-size": "20m", "max-file": "1" } },
      },
    });
    if (created.status !== 201) return await finish("failed", null, `container_create_failed_${created.status}`);
    containerId = created.json.Id;
    const put = await docker("PUT", `/containers/${containerId}/archive?path=/tmp`, gz, { timeoutMs: 300_000 });
    if (put.status !== 200) return await finish("failed", null, "source_copy_failed");
    const started = await docker("POST", `/containers/${containerId}/start`);
    if (started.status !== 204) return await finish("failed", null, "container_start_failed");
    const deadline = setTimeout(() => { timedOut = true; docker("POST", `/containers/${containerId}/kill`).catch(() => undefined); }, (pipeline.timeoutMinutes + 2) * 60_000);
    const ticker = setInterval(async () => {
      const answer = await send();
      if (answer?.cancel && !cancelled) { cancelled = true; say("##v19 cancelled in V19"); docker("POST", `/containers/${containerId}/kill`).catch(() => undefined); }
    }, 3000);
    try {
      await docker("GET", `/containers/${containerId}/logs?follow=1&stdout=1&stderr=1`, undefined, {
        raw: true, timeoutMs: (pipeline.timeoutMinutes + 5) * 60_000,
        onLine: (raw) => {
          const line = raw.replace(ANSI_RE, "").replace(/\r$/, "").replace(/^.*\r/, "");
          const marker = /^##v19-step (\d+) (start|end)(?: (\d+))?$/.exec(line.trim());
          if (marker) {
            const i = Number(marker[1]);
            if (i >= steps.length) return;
            if (marker[2] === "start") { stepIndex = i; stepStartedAt = Date.now(); steps[i] = { status: "running", durationMs: null }; say(`##v19 ▶ ${pipeline.steps[i].name}`); }
            else { const rc = Number(marker[3]); steps[i] = { status: rc === 0 ? "succeeded" : rc === 124 ? "timed_out" : "failed", durationMs: Date.now() - stepStartedAt }; say(`##v19 ${rc === 0 ? "✓" : "✗"} ${pipeline.steps[i].name} (${Math.round((Date.now() - stepStartedAt) / 1000)}s${rc ? `, exit ${rc}` : ""})`); }
            return;
          }
          say(line.length > 4000 ? `${line.slice(0, 4000)}…` : line);
          if (pending.length > 512 * 1024) pending = pending.slice(-512 * 1024);
        },
      });
    } finally { clearInterval(ticker); clearTimeout(deadline); }
    const waited = await docker("POST", `/containers/${containerId}/wait`, undefined, { timeoutMs: 120_000 });
    const exitCode = Number(waited.json?.StatusCode ?? -1);
    if (stepIndex >= 0 && steps[stepIndex].status === "running") steps[stepIndex] = { status: timedOut ? "timed_out" : "failed", durationMs: Date.now() - stepStartedAt };
    const status = cancelled ? "cancelled" : timedOut ? "timed_out" : exitCode === 0 ? "succeeded" : steps.some((s) => s.status === "timed_out") ? "timed_out" : "failed";
    return await finish(status, exitCode, status === "failed" && exitCode >= 90 && exitCode <= 92 ? "runner_setup_failed" : null);
  } catch (e) {
    say(`##v19 runner error: ${String(e.message).slice(0, 300)}`);
    return await finish("failed", null, "runner_error");
  }
}

// A test-job container left behind by an agent restart belongs to a job V19 has already given up on (its lease
// ran out), so remove it before taking new work.
async function removeOrphanCiContainers() {
  const filters = encodeURIComponent(JSON.stringify({ label: ["v19.ci.job"] }));
  const list = await docker("GET", `/containers/json?all=1&filters=${filters}`).catch(() => null);
  for (const c of Array.isArray(list?.json) ? list.json : []) await docker("DELETE", `/containers/${c.Id}?force=1&v=1`).catch(() => undefined);
}
let ciOrphansRemoved = false;

async function ciTick() {
  if (!ciConfig.enabled || ciBusy || !CRED) return;
  ciBusy = true;
  try {
    if (!ciOrphansRemoved) { await removeOrphanCiContainers(); ciOrphansRemoved = true; }
    const { job } = await v19("POST", "/api/hosting/agent/ci/claim", {}, CRED);
    if (job) { log(`test job ${job.jobId}: ${job.repository}@${String(job.commitSha).slice(0, 12)}`); await runCiJob(job); }
  } catch (e) {
    log(`test jobs: ${e.message}`);
  } finally {
    ciBusy = false;
  }
}
setInterval(() => { ciTick().catch(() => undefined); }, 10_000).unref();

// ---------- V19 Batch tasks ----------

const BATCH_SLOTS = 3;
const BATCH_TASK_RE = /^[A-Za-z0-9_-]{1,64}$/;
const BATCH_IMAGE_RE = /^(?:[a-z0-9]+(?:[._-][a-z0-9]+)*(?::\d{1,5})?\/)?[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*(?::[A-Za-z0-9_][A-Za-z0-9._-]{0,127})?(?:@sha256:[0-9a-f]{64})?$/;
const batchRunning = new Set();

async function runBatchTask(task) {
  const id = task.taskRunId;
  let pending = "";
  let cancelled = false, timedOut = false, containerId = null;
  const secrets = secretPairs(task.secrets);
  const mask = masker(secrets);
  const say = (line) => { pending += `${mask(line)}\n`; if (pending.length > 512 * 1024) pending = pending.slice(-512 * 1024); };
  const send = async (done) => {
    const text = pending; pending = "";
    return v19("POST", "/api/hosting/agent/batch/report", { taskRunId: id, log: text, ...(done ? { done } : {}) }, CRED).catch((e) => { pending = text + pending; return { error: e.message }; });
  };
  const finish = async (status, exitCode, reason) => {
    if (containerId) await docker("DELETE", `/containers/${containerId}?force=1&v=1`).catch(() => undefined);
    for (let attempt = 0; attempt < 5; attempt++) {
      const answer = await send({ status, exitCode, reason });
      if (!answer?.error || /task_not_found/.test(answer.error)) break;
      await sleep(2000 * (attempt + 1));
    }
    log(`batch task ${task.flow}/${task.task} attempt ${task.attempt}: ${status}`);
  };
  try {
    if (!BATCH_TASK_RE.test(id) || typeof task.command !== "string" || !task.command || !BATCH_IMAGE_RE.test(String(task.image))) return await finish("failed", null, "task_refused_by_agent");
    const timeoutMinutes = Math.max(1, Math.min(360, Number(task.timeoutMinutes) || 30));
    say(`##v19 V19 Batch ${VERSION} on ${os.arch()} · ${task.flow}/${task.task} attempt ${task.attempt} · ${task.image}`);
    await pull(task.image);
    const env = [];
    for (const [k, v] of Object.entries(task.env ?? {})) if (/^[A-Z][A-Z0-9_]{0,63}$/.test(k) && typeof v === "string") env.push(`${k}=${v}`);
    for (const [k, v] of secrets) env.push(`${k}=${v}`);
    if (secrets.length) say(`##v19 V19 Secrets: ${secrets.map((p) => p[0]).join(", ")}`);
    const name = `v19-batch-${id.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40)}-${task.attempt}`;
    await docker("DELETE", `/containers/${name}?force=1&v=1`).catch(() => undefined);
    const created = await docker("POST", `/containers/create?name=${name}`, {
      Image: task.image, Cmd: ["sh", "-c", task.command], Env: env, Tty: true,
      Labels: { "v19.batch.task": id },
      HostConfig: {
        NanoCpus: 1e9, Memory: 2048 * 1048576, MemorySwap: 2560 * 1048576, PidsLimit: 1024,
        CapDrop: ["ALL"], SecurityOpt: ["no-new-privileges"],
        LogConfig: { Type: "json-file", Config: { "max-size": "20m", "max-file": "1" } },
      },
    });
    if (created.status !== 201) return await finish("failed", null, `container_create_failed_${created.status}`);
    containerId = created.json.Id;
    const started = await docker("POST", `/containers/${containerId}/start`);
    if (started.status !== 204) return await finish("failed", null, "container_start_failed");
    const deadline = setTimeout(() => { timedOut = true; say(`##v19 stopped after ${timeoutMinutes} minutes`); docker("POST", `/containers/${containerId}/kill`).catch(() => undefined); }, timeoutMinutes * 60_000);
    const ticker = setInterval(async () => {
      const answer = await send();
      if (answer?.cancel && !cancelled) { cancelled = true; say("##v19 cancelled in V19"); docker("POST", `/containers/${containerId}/kill`).catch(() => undefined); }
    }, 3000);
    try {
      await docker("GET", `/containers/${containerId}/logs?follow=1&stdout=1&stderr=1`, undefined, {
        raw: true, timeoutMs: (timeoutMinutes + 5) * 60_000,
        onLine: (raw) => { const line = raw.replace(ANSI_RE, "").replace(/\r$/, "").replace(/^.*\r/, ""); say(line.length > 4000 ? `${line.slice(0, 4000)}…` : line); },
      });
    } finally { clearInterval(ticker); clearTimeout(deadline); }
    const waited = await docker("POST", `/containers/${containerId}/wait`, undefined, { timeoutMs: 120_000 });
    const exitCode = Number(waited.json?.StatusCode ?? -1);
    const status = cancelled ? "cancelled" : timedOut ? "timed_out" : exitCode === 0 ? "succeeded" : "failed";
    return await finish(status, exitCode, null);
  } catch (e) {
    say(`##v19 agent error: ${String(e.message).slice(0, 300)}`);
    return await finish("failed", null, "agent_error");
  }
}

let batchOrphansRemoved = false;
async function batchTick() {
  if (!CRED || batchRunning.size >= BATCH_SLOTS) return;
  if (!batchOrphansRemoved) {
    // A task container left behind by an agent restart belongs to an attempt V19 has already given up on.
    const filters = encodeURIComponent(JSON.stringify({ label: ["v19.batch.task"] }));
    const list = await docker("GET", `/containers/json?all=1&filters=${filters}`).catch(() => null);
    for (const c of Array.isArray(list?.json) ? list.json : []) await docker("DELETE", `/containers/${c.Id}?force=1&v=1`).catch(() => undefined);
    batchOrphansRemoved = true;
  }
  while (batchRunning.size < BATCH_SLOTS) {
    const { task } = await v19("POST", "/api/hosting/agent/batch/claim", {}, CRED);
    if (!task) return;
    batchRunning.add(task.taskRunId);
    runBatchTask(task).catch(() => undefined).finally(() => batchRunning.delete(task.taskRunId));
  }
}
setInterval(() => { batchTick().catch((e) => log(`batch tasks: ${e.message}`)); }, 10_000).unref();

// ---------- sign in with V19 ----------
//
// Tokens are "<base64url JSON>.<base64url HMAC-SHA256>" with the app's key (V19 derives it per app and version and
// sends it with the routing; lib/hosting/hostingMemberAccess.ts has the same rules). "h" is V19's 2-minute hand-off,
// "c" this server's 12-hour cookie, "s" a share link (up to 7 days, lib/hosting/hostingShareLinks.ts); all name the
// app, slot, address and version, so a cookie works only where it was set and stops when V19 signs everyone out.
// A cookie made from a share link never outlives the link.

function signAccess(key, payload) {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${crypto.createHmac("sha256", key).update(body).digest("base64url")}`;
}
function openAccess(key, token, want, nowSeconds) {
  if (typeof token !== "string" || token.length > 1000) return false;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return false;
  const expected = Buffer.from(crypto.createHmac("sha256", key).update(body).digest("base64url"));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !crypto.timingSafeEqual(expected, got)) return false;
  let p;
  try { p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return false; }
  return p && p.t === want.t && p.a === want.a && p.s === want.s && p.h === want.h && p.v === want.v && typeof p.e === "number" && p.e > nowSeconds;
}
/** The expiry of a token whose signature was already checked. */
function accessExpiry(token) {
  try { const e = JSON.parse(Buffer.from(String(token).split(".")[0], "base64url").toString("utf8")).e; return Number.isInteger(e) ? e : 0; } catch { return 0; }
}
function accessCookie(header) {
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === ACCESS_COOKIE) return part.slice(i + 1).trim();
  }
  return null;
}
function safeNext(raw) {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//") || raw.length > 2000 || /[\\\x00-\x20\x7f]/.test(raw) || raw.startsWith("/.v19/")) return "/";
  return raw;
}
/** The slot's sign-in settings and the address asked for, or why there is nothing to check against. */
function accessContext(slot, hostHeader) {
  const live = SLOT_RE.test(slot || "") ? running.get(slot) : undefined;
  const ma = live ? cleanRouting(live.routing).memberAccess : null;
  if (!live || !ma) return { error: 403 };
  if (ma.locked) return { error: 503 };
  const host = String(hostHeader || "").split(",")[0].trim().toLowerCase().replace(/:\d+$/, "");
  if (!live.domains.includes(host)) return { error: 403 };
  return { ma, host };
}
// ---------- rate limits ----------
//
// A fixed window per environment (slot), limit and visitor address, the same rule as countRequest in
// lib/hosting/hostingRateLimits.ts. Kept in memory only, so a restart starts every window again. At most
// RL_MAX_KEYS addresses are tracked; when that is full and nothing has expired, new addresses are let through
// uncounted rather than refused.
const RL_MAX_KEYS = 100_000;
const rlCounters = new Map();
const rlHits = new Map();
function countRequest(counters, key, limit, windowSeconds, nowMs) {
  const c = counters.get(key);
  const windowMs = windowSeconds * 1000;
  if (!c || nowMs - c.start >= windowMs) {
    counters.set(key, { start: nowMs, n: 1 });
    return { over: 1 > limit, retryAfter: windowSeconds };
  }
  c.n++;
  return { over: c.n > limit, retryAfter: Math.max(1, Math.ceil((c.start + windowMs - nowMs) / 1000)) };
}
function pruneLimits(nowMs) {
  for (const [k, c] of rlCounters) if (nowMs - c.start >= 600_000) rlCounters.delete(k);
}
setInterval(() => pruneLimits(Date.now()), 60_000).unref();
function takeLimitHits(slot) {
  const out = [];
  for (const [k, n] of rlHits) if (k.startsWith(`${slot}|`)) { out.push([k.slice(slot.length + 1), n]); rlHits.delete(k); }
  return out;
}
function handleLimit(url, req, res) {
  const slot = url.searchParams.get("slot") || "";
  const id = url.searchParams.get("rule") || "";
  const live = SLOT_RE.test(slot) && FW_ID_RE.test(id) ? running.get(slot) : undefined;
  const rule = live ? cleanRouting(live.routing).rateLimits.find((x) => x.id === id) : undefined;
  if (!rule) return accessReply(res, 200); // a limit that was just removed lets the request through
  const ip = String(req.headers["x-v19-client"] || "").trim().slice(0, 64);
  if (!ip) return accessReply(res, 200);
  const now = Date.now();
  const key = `${slot}|${id}|${ip}`;
  if (!rlCounters.has(key) && rlCounters.size >= RL_MAX_KEYS) { pruneLimits(now); if (rlCounters.size >= RL_MAX_KEYS) return accessReply(res, 200); }
  const c = countRequest(rlCounters, key, rule.limit, rule.windowSeconds, now);
  if (!c.over) return accessReply(res, 200);
  const hk = `${slot}|${id}`;
  rlHits.set(hk, (rlHits.get(hk) ?? 0) + 1);
  if (rule.action === "log") return accessReply(res, 200);
  return accessReply(res, 429, { "Retry-After": String(c.retryAfter) }, "Too many requests. Try again shortly.");
}

const accessReply = (res, status, headers = {}, body = "") => { res.writeHead(status, { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8", ...headers }); res.end(body); };
function handleAccess(req, res) {
  const url = new URL(req.url || "/", "http://agent");
  const now = Math.floor(Date.now() / 1000);
  if (req.method === "GET" && url.pathname === "/v19/limit") return handleLimit(url, req, res);
  if (req.method === "GET" && url.pathname === "/v19/check") {
    const slot = url.searchParams.get("slot") || "";
    const c = accessContext(slot, req.headers["x-forwarded-host"] || req.headers.host);
    if (c.error) return accessReply(res, c.error, {}, c.error === 503 ? "Signing in with V19 isn't available on this server right now." : "Forbidden");
    const want = { t: "c", a: c.ma.appId, s: slot, h: c.host, v: c.ma.version };
    if (openAccess(c.ma.key, accessCookie(req.headers.cookie), want, now)) return accessReply(res, 200);
    const method = String(req.headers["x-forwarded-method"] || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") return accessReply(res, 401, {}, "Sign in with V19 first.");
    const next = safeNext(String(req.headers["x-forwarded-uri"] || "/"));
    const to = `${V19_URL}/api/hosting/access?app=${encodeURIComponent(c.ma.appId)}&slot=${encodeURIComponent(slot)}&host=${encodeURIComponent(c.host)}&next=${encodeURIComponent(next)}`;
    return accessReply(res, 302, { Location: to }, "Sign in with V19");
  }
  if (req.method === "GET" && url.pathname === "/.v19/access") {
    const slot = String(req.headers["x-v19-slot"] || "");
    const c = accessContext(slot, req.headers["x-forwarded-host"] || req.headers.host);
    if (c.error) return accessReply(res, c.error, {}, "Forbidden");
    const want = { t: "h", a: c.ma.appId, s: slot, h: c.host, v: c.ma.version };
    const t = url.searchParams.get("t");
    let seconds = ACCESS_COOKIE_SECONDS;
    if (!openAccess(c.ma.key, t, want, now)) {
      const shareEnds = openAccess(c.ma.key, t, { ...want, t: "s" }, now) ? accessExpiry(t) : 0;
      if (!shareEnds || shareEnds - now > SHARE_MAX_SECONDS + 60) return accessReply(res, 403, {}, "This link has expired or was stopped. Ask whoever shared it for a new one, or open the address again.");
      seconds = Math.min(ACCESS_COOKIE_SECONDS, shareEnds - now);
    }
    const cookie = signAccess(c.ma.key, { ...want, t: "c", e: now + seconds });
    return accessReply(res, 303, { Location: safeNext(url.searchParams.get("next")), "Set-Cookie": `${ACCESS_COOKIE}=${cookie}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${seconds}`, "Referrer-Policy": "no-referrer" });
  }
  return accessReply(res, 404, {}, "Not found");
}
function startAccessServer() {
  const server = http.createServer((req, res) => { try { handleAccess(req, res); } catch { accessReply(res, 500, {}, "Error"); } });
  server.headersTimeout = 10_000;
  server.requestTimeout = 10_000;
  server.on("error", (e) => log(`sign-in check stopped: ${e.message}`));
  server.listen(ACCESS_PORT, "0.0.0.0", () => log(`sign-in check listening on ${ACCESS_PORT} (private network only)`));
}

// ---------- main loop ----------

async function loop() {
  if (!fs.existsSync(DOCKER_SOCKET)) throw new Error("Docker socket not mounted at /var/run/docker.sock");
  fs.mkdirSync(path.join(DATA, "env"), { recursive: true, mode: 0o700 });
  fs.mkdirSync(ACCESS_DIR, { recursive: true });
  if (!RUNNER_ONLY) startAccessServer();
  CRED = await credential();
  let lastFacts = 0; // clock minute of the last facts, metrics and traffic sample
  for (;;) {
    let pollSeconds = 15;
    try {
      const desired = await v19("GET", "/api/hosting/agent/desired", undefined, CRED);
      pollSeconds = Math.min(Math.max(Number(desired.pollSeconds) || 15, 3), 300);
      if (desired.ci && typeof desired.ci === "object") {
        const cpus = Math.min(Math.max(Math.round(Number(desired.ci.cpus) || 2), 1), Math.max(1, os.cpus().length));
        const memoryMb = Math.min(Math.max(Math.round(Number(desired.ci.memoryMb) || 10240), 2048), Math.max(2048, Math.floor(os.totalmem() / 1048576) - 1024));
        ciConfig = { enabled: desired.ci.enabled === true, cpus, memoryMb };
      }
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
      await removeDisks(desired).catch((e) => log(`disks: ${e.message}`));
      await tendDatabases(desired).catch((e) => log(`databases: ${e.message}`));
      await tendNetworks(desired.networks).catch((e) => log(`networks: ${e.message}`));
      await tendDiskBackups(desired).catch((e) => log(`disk backups: ${e.message}`));
      tendOffsite(desired);
      const now = new Date();
      workerSlots = new Set(desired.slots.filter((s) => [s.current, s.next, s.canary].some((r) => r?.worker === true)).map((s) => s.slot));
      for (const s of desired.slots) {
        // A canary V19 rolled back or a newer deploy replaced stops taking traffic before anything else happens.
        if (!inflight.has(s.slot) && running.get(s.slot)?.canary && (!s.canary || s.canary.rolloutId !== running.get(s.slot).canary.rolloutId)) {
          inflight.set(s.slot, "canary");
          await tendCanary(s.slot, s).catch((e) => log(`${s.slot}: ${e.message}`)).finally(() => inflight.delete(s.slot));
        }
        // A new version goes first; keeping the current one at its copies and limits waits until it is done.
        const rollingOut = Boolean(s.next && valid(s.slot, s.next));
        if (rollingOut && !inflight.has(s.slot)) {
          inflight.set(s.slot, s.next.rolloutId);
          log(`${s.slot}: rolling out ${s.next.build ? `commit ${s.next.commitSha.slice(0, 12)} (build)` : s.next.image}`);
          apply(s.slot, s.next).catch((e) => log(`${s.slot}: rollout crashed: ${e.message}`)).finally(() => inflight.delete(s.slot));
        }
        if (s.current && valid(s.slot, s.current)) {
          // Keep the current version at its copies and limits (and start it again after a reboot or cleanup).
          if (!rollingOut && !inflight.has(s.slot)) {
            inflight.set(s.slot, "reconcile");
            (async () => { await reconcile(s.slot, s.current); await tendCanary(s.slot, s); await tidy(s.slot, s); })()
              .catch((e) => log(`${s.slot}: ${e.message}`)).finally(() => { if (inflight.get(s.slot) === "reconcile") inflight.delete(s.slot); });
          }
          slotMask.set(s.slot, masker(secretPairs(s.current.secrets)));
          if (s.current.watchLogs) await streamAppLogs(s.slot, s.current).catch(() => undefined);
          scheduleJobs(s, now);
        }
      }
      // After a restart, wait until every live app is adopted again before rewriting the proxy, so a restart
      // or agent upgrade never takes sites offline for a moment.
      const live = desired.slots.filter((s) => s.current && valid(s.slot, s.current)).map((s) => s.slot);
      // A machine that only runs test jobs has no proxy. And a proxy that is down must never stop the facts and
      // metrics below from reaching V19, or the server page keeps showing a machine that is long gone.
      if (!RUNNER_ONLY && (live.every((slot) => running.has(slot)) || Date.now() - agentStartedAt > 120_000)) {
        await routeCaddy().then(() => { lastRouteError = ""; }, (e) => { if (e.message !== lastRouteError) log(`routing failed: ${e.message}`); lastRouteError = e.message; });
      }
      const extra = {};
      // Once per clock minute, so every minute of traffic lands in its own sample (no gaps in the charts).
      const thisMinute = Math.floor(Date.now() / 60_000);
      if (thisMinute !== lastFacts) {
        await readStorage().catch(() => undefined);
        extra.facts = await facts(); extra.metrics = await metrics(); lastFacts = thisMinute;
        await inspectCopies().catch(() => undefined);
        extra.traffic = await traffic().catch(() => []);
        if (analyticsOut.length) extra.analytics = analyticsOut.splice(0);
      }
      if (events.length) extra.events = events.splice(0, 50);
      if (dbReports.length) extra.databases = dbReports.splice(0, 40);
      if (diskReports.length) extra.disks = diskReports.splice(0, 40);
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
