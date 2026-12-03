#!/usr/bin/env node
// V19 Hosting agent (working name "Homeport"). Runs on a rented cloud server, in a container, next to Caddy.
//
// It PULLS from V19 what should run and reports back. V19 never logs in to this server: there is no inbound
// SSH and V19 holds no key for it. The agent's own credential is stored in /data/credential (mode 600).
//
// For each slot V19 returns { current, next }. A "next" rollout is applied like this:
//   pull image@sha256 -> start a new container beside the old one -> wait for its health path ->
//   point Caddy's HTTPS routes at it -> stop the old container -> report healthy.
// If the health check fails, the new container is removed, the old one keeps serving, and the last log
// lines are reported (V19 removes secret-looking values again before storing them).
//
// Zero dependencies: Node's own http client talks to the Docker Engine API over /var/run/docker.sock.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const VERSION = "0.1.0";
const V19_URL = (process.env.V19_URL || "https://visionxixlabs.com").replace(/\/+$/, "");
const DATA = process.env.V19_HOSTING_DATA || "/data";
const NETWORK = "v19-hosting";
const CADDY = "v19-hosting-caddy";
const DOCKER_SOCKET = "/var/run/docker.sock";
const HEALTH_TIMEOUT_MS = 180_000;
const SLOT_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const IMAGE_RE = /^[a-z0-9][a-z0-9._\/:-]{0,254}@sha256:[0-9a-f]{64}$/;

const log = (...args) => console.log(new Date().toISOString(), ...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function docker(method, apiPath, body, { headers = {}, raw = false, timeoutMs = 600_000 } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
    const req = http.request({ socketPath: DOCKER_SOCKET, path: `/v1.43${apiPath}`, method, timeout: timeoutMs, headers: { ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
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

async function v19(method, apiPath, body, credential) {
  const res = await fetch(`${V19_URL}${apiPath}`, {
    method,
    headers: { "Content-Type": "application/json", "User-Agent": `v19-hosting-agent/${VERSION}`, ...(credential ? { Authorization: `Bearer ${credential}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) throw new Error(`v19 ${apiPath} ${res.status} ${json?.error ?? ""}`.trim());
  return json.data;
}

async function facts() {
  const info = await docker("GET", "/info").catch(() => null);
  let diskFreeMb;
  try { const s = fs.statfsSync(DATA); diskFreeMb = Math.round((s.bavail * s.bsize) / 1048576); } catch { /* unknown */ }
  const arch = { aarch64: "arm64", x86_64: "amd64" }[info?.json?.Architecture] ?? info?.json?.Architecture;
  return {
    architecture: typeof arch === "string" ? arch.toLowerCase() : undefined,
    os: typeof info?.json?.OperatingSystem === "string" ? info.json.OperatingSystem.slice(0, 80) : undefined,
    dockerVersion: info?.json?.ServerVersion,
    agentVersion: VERSION,
    publicIp: process.env.V19_PUBLIC_IP || undefined,
    memoryMb: info?.json?.MemTotal ? Math.round(info.json.MemTotal / 1048576) : undefined,
    diskFreeMb,
    uptimeSeconds: Math.round(os.uptime()),
  };
}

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

function registryAuth(image) {
  // Optional, for private images: /data/registry-auth.json = [{ "serveraddress": "ghcr.io", "username": "...", "password": "<read-only token>" }]
  try {
    const list = JSON.parse(fs.readFileSync(path.join(DATA, "registry-auth.json"), "utf8"));
    const host = image.split("/")[0];
    const entry = (Array.isArray(list) ? list : []).find((e) => e && e.serveraddress === host);
    return entry ? { "X-Registry-Auth": Buffer.from(JSON.stringify(entry)).toString("base64url") } : {};
  } catch { return {}; }
}

async function pull(image) {
  const res = await docker("POST", `/images/create?fromImage=${encodeURIComponent(image)}`, undefined, { headers: registryAuth(image), timeoutMs: 900_000 });
  const failure = String(res.text || "").split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((m) => m && m.error);
  if (res.status !== 200 || failure) throw new Error(`pull failed: ${failure?.error ?? `status ${res.status}`}`.slice(0, 280));
}

function slotEnv(slot) {
  // Secrets live on the server only: /data/env/<slot>.env (KEY=VALUE lines). V19 sends plain variables.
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

async function startContainer(slot, rollout) {
  const name = containerName(slot, rollout.rolloutId);
  await removeContainer(name);
  const env = [...rollout.config.map(([k, v]) => `${k}=${v}`), ...slotEnv(slot), `PORT=${rollout.port}`];
  const created = await docker("POST", `/containers/create?name=${name}`, {
    Image: rollout.image,
    Env: env,
    Labels: { "v19.hosting.slot": slot, "v19.hosting.rollout": rollout.rolloutId, "v19.hosting.commit": rollout.commitSha },
    HostConfig: { NetworkMode: NETWORK, RestartPolicy: { Name: "unless-stopped" }, LogConfig: { Type: "json-file", Config: { "max-size": "10m", "max-file": "3" } } },
  });
  if (created.status !== 201) throw new Error(`create failed: ${created.json?.message ?? created.status}`.slice(0, 280));
  const started = await docker("POST", `/containers/${created.json.Id}/start`);
  if (started.status !== 204 && started.status !== 304) throw new Error(`start failed: ${started.json?.message ?? started.status}`.slice(0, 280));
  return name;
}

async function healthy(name, rollout) {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  let last = "no answer";
  while (Date.now() < deadline) {
    const state = await docker("GET", `/containers/${name}/json`).catch(() => null);
    if (state?.json?.State && !state.json.State.Running && state.json.State.Status === "exited") return { ok: false, reason: `the app exited (code ${state.json.State.ExitCode})` };
    try {
      const res = await fetch(`http://${name}:${rollout.port}${rollout.healthPath}`, { signal: AbortSignal.timeout(5000), redirect: "manual" });
      if (res.status < 400) return { ok: true };
      last = `health path answered ${res.status}`;
    } catch { last = "health path did not answer"; }
    await sleep(3000);
  }
  return { ok: false, reason: `${last} within ${HEALTH_TIMEOUT_MS / 1000} seconds` };
}

async function logTail(name) {
  const res = await docker("GET", `/containers/${name}/logs?stdout=1&stderr=1&tail=200`, undefined, { raw: true }).catch(() => null);
  if (!res) return "";
  const buf = res.body; const out = [];
  // Docker multiplexes stdout/stderr with an 8-byte header per frame when the container has no TTY.
  for (let i = 0; i + 8 <= buf.length;) {
    const size = buf.readUInt32BE(i + 4);
    if (buf[i] > 2 || i + 8 + size > buf.length) { out.push(buf.subarray(i).toString("utf8")); break; }
    out.push(buf.subarray(i + 8, i + 8 + size).toString("utf8")); i += 8 + size;
  }
  return out.join("").slice(-16000);
}

let lastCaddyfile = "";
async function routeCaddy(routes) {
  const email = process.env.V19_ACME_EMAIL ? `\n  email ${process.env.V19_ACME_EMAIL}` : "";
  const blocks = routes.filter((r) => r.domains.length).map((r) => `${r.domains.join(", ")} {\n  encode zstd gzip\n  reverse_proxy ${r.container}:${r.port}\n}`);
  const caddyfile = `{\n  admin 0.0.0.0:2019 {\n    origins ${CADDY}:2019\n  }${email}\n}\n\n${blocks.join("\n\n")}\n`;
  if (caddyfile === lastCaddyfile) return;
  const res = await fetch(`http://${CADDY}:2019/load`, { method: "POST", headers: { "Content-Type": "text/caddyfile" }, body: caddyfile, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`caddy reload failed: ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
  fs.writeFileSync(path.join(DATA, "Caddyfile"), caddyfile);
  lastCaddyfile = caddyfile;
  log(`routes updated (${blocks.length} site${blocks.length === 1 ? "" : "s"})`);
}

async function report(cred, rollouts, withFacts) {
  await v19("POST", "/api/hosting/agent/report", { ...(withFacts ? { facts: await facts() } : {}), rollouts }, cred).catch((e) => log(`report failed: ${e.message}`));
}

function valid(slot, r) {
  return r && SLOT_RE.test(slot) && IMAGE_RE.test(r.image) && Number.isInteger(r.port) && r.port > 0 && r.port < 65536 && /^\/[A-Za-z0-9._~\/-]*$/.test(r.healthPath) && Array.isArray(r.config) && Array.isArray(r.domains);
}

async function apply(cred, slot, next, current) {
  log(`${slot}: rolling out ${next.image}`);
  await report(cred, [{ rolloutId: next.rolloutId, status: "pulling" }]);
  try { await pull(next.image); } catch (e) { return report(cred, [{ rolloutId: next.rolloutId, status: "failed", reason: e.message }]); }
  await report(cred, [{ rolloutId: next.rolloutId, status: "starting" }]);
  let name;
  try { name = await startContainer(slot, next); } catch (e) { return report(cred, [{ rolloutId: next.rolloutId, status: "failed", reason: e.message }]); }
  const health = await healthy(name, next);
  if (!health.ok) {
    const tail = await logTail(name);
    await removeContainer(name);
    log(`${slot}: failed (${health.reason}); previous version keeps serving`);
    return report(cred, [{ rolloutId: next.rolloutId, status: "failed", reason: health.reason, logTail: tail }]);
  }
  return { name, report: { rolloutId: next.rolloutId, status: "healthy", logTail: await logTail(name) }, previous: current };
}

async function loop() {
  if (!fs.existsSync(DOCKER_SOCKET)) throw new Error("Docker socket not mounted at /var/run/docker.sock");
  fs.mkdirSync(path.join(DATA, "env"), { recursive: true, mode: 0o700 });
  const cred = await credential();
  let lastFacts = 0;
  for (;;) {
    let pollSeconds = 15;
    try {
      const desired = await v19("GET", "/api/hosting/agent/desired", undefined, cred);
      pollSeconds = Math.min(Math.max(Number(desired.pollSeconds) || 15, 5), 300);
      const routes = [];
      const finished = [];
      for (const s of desired.slots) {
        let running = s.current && valid(s.slot, s.current) ? { container: containerName(s.slot, s.current.rolloutId), port: s.current.port, domains: s.current.domains, rolloutId: s.current.rolloutId } : null;
        // After a reboot or a manual cleanup, start the current version again (it already passed its checks).
        if (running) {
          const st = await docker("GET", `/containers/${running.container}/json`).catch(() => null);
          if (!st || st.status === 404) { try { await pull(s.current.image); await startContainer(s.slot, s.current); log(`${s.slot}: restarted current version`); } catch (e) { log(`${s.slot}: could not restart current version: ${e.message}`); } }
        }
        if (s.next && valid(s.slot, s.next)) {
          const result = await apply(cred, s.slot, s.next, s.current);
          if (result && result.name) {
            running = { container: result.name, port: s.next.port, domains: s.next.domains, rolloutId: s.next.rolloutId };
            finished.push(result.report);
          }
        }
        if (running) routes.push({ ...running, slot: s.slot });
      }
      await routeCaddy(routes);
      // Only after traffic moved: report healthy, then remove containers that no longer serve.
      if (finished.length) await report(cred, finished, false);
      for (const r of routes) {
        for (const c of await slotContainers(r.slot)) {
          if (!(c.Names || []).includes(`/${r.container}`)) { await removeContainer(c.Id); log(`${r.slot}: removed old container ${c.Names?.[0] ?? c.Id}`); }
        }
      }
      if (Date.now() - lastFacts > 60_000) { await report(cred, [], true); lastFacts = Date.now(); }
    } catch (e) {
      log(`cycle failed: ${e.message}`);
      if (/agent_credential_invalid/.test(e.message)) { log("This server was removed or revoked in V19. Stopping."); process.exit(2); }
    }
    await sleep(pollSeconds * 1000);
  }
}

loop().catch((e) => { log(`fatal: ${e.message}`); process.exit(1); });
