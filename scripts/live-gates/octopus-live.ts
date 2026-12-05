// Live test of V19's Octopus Deploy gate against a real Octopus Server (Linux container, test-only).
// Drives a real deployment that waits on a manual intervention, then lets V19's own request builders
// find it, take responsibility and Proceed (and, on a second deployment, Abort). Prints JSON results.
import { octopusListRequest, pickOctopusIntervention, octopusResponsibleRequest, octopusSubmitRequest, whoAmIRequest, readAccountName, parseOctopusWaiting } from "../../lib/externalGates/harnessOctopus";

const origin = process.env.OCTOPUS_URL ?? "http://localhost:1322";
let key = process.env.OCTOPUS_KEY ?? "";
const secret = { token: key };
const H: Record<string, string> = { "X-Octopus-ApiKey": key, "Content-Type": "application/json" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const results: Record<string, unknown> = {};

async function api(method: string, path: string, body?: unknown) {
  const r = await fetch(`${origin}${path}`, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}
async function send(req: { url: string; init: RequestInit }) {
  const r = await fetch(req.url, req.init);
  const text = await r.text();
  return { status: r.status, body: text ? (() => { try { return JSON.parse(text); } catch { return text.slice(0, 300); } })() : null };
}

async function waitForServer() {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`${origin}/api/users/me`, { headers: H });
      if (r.status === 200) return;
      if (r.status === 401) { await loginForKey(); return; }
    } catch { /* starting */ }
    await sleep(5000);
  }
  throw new Error("octopus_not_ready");
}

// Fallback when the container did not take ADMIN_API_KEY: sign in as the admin and mint a key.
async function loginForKey() {
  const login = await fetch(`${origin}/api/users/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ Username: "admin", Password: process.env.OCTOPUS_ADMIN_PASSWORD }) });
  if (!login.ok) throw new Error(`login ${login.status}`);
  const cookies = login.headers.getSetCookie().map((c) => c.split(";")[0]);
  const csrf = cookies.find((c) => c.startsWith("Octopus-Csrf-Token"))?.split("=").slice(1).join("=") ?? "";
  const user = await login.json();
  const made = await fetch(`${origin}/api/users/${user.Id}/apikeys`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookies.join("; "), "X-Octopus-Csrf-Token": decodeURIComponent(csrf) }, body: JSON.stringify({ Purpose: "V19 live test" }) });
  if (!made.ok) throw new Error(`apikey ${made.status} ${(await made.text()).slice(0, 200)}`);
  key = (await made.json()).ApiKey;
  secret.token = key; H["X-Octopus-ApiKey"] = key;
  results.keyFrom = "login";
}

async function deployAndDecide(space: string, projectId: string, envId: string, version: string, decision: "succeeded" | "failed") {
  const release = await api("POST", `/api/${space}/releases`, { ProjectId: projectId, Version: version });
  const dep = await api("POST", `/api/${space}/deployments`, { ReleaseId: release.Id, EnvironmentId: envId });
  const waiting = parseOctopusWaiting({ taskId: dep.TaskId, spaceId: space, project: "V19 live", release: version, environment: "Production" });
  if (!waiting.ok) throw new Error(`parseOctopusWaiting refused real ids: ${waiting.error}`);
  let picked: ReturnType<typeof pickOctopusIntervention> = null;
  let listStatus = 0;
  for (let i = 0; i < 60 && !picked; i++) {
    const res = await send(octopusListRequest(origin, secret, waiting.value));
    listStatus = res.status;
    picked = pickOctopusIntervention(res.body, dep.TaskId);
    if (!picked) await sleep(3000);
  }
  if (!picked) { const t = await api("GET", `/api/tasks/${dep.TaskId}`); throw new Error(`no pending manual intervention found (list ${listStatus}, task ${t.State}: ${t.ErrorMessage ?? ""})`); }
  const responsible = picked.hasResponsibility ? { status: "already" } : await send(octopusResponsibleRequest(origin, secret, space, picked.id));
  const submit = await send(octopusSubmitRequest(origin, secret, space, picked.id, decision, `V19 live test: ${decision}`));
  let task: { State: string } = { State: "?" };
  for (let i = 0; i < 60; i++) { task = await api("GET", `/api/tasks/${dep.TaskId}`); if (task.State !== "Executing" && task.State !== "Queued") break; await sleep(3000); }
  return { taskId: dep.TaskId, interruption: picked, responsibleStatus: responsible.status, submitStatus: submit.status, submitError: submit.status >= 300 ? submit.body : undefined, finalTaskState: task.State };
}

async function main() {
  await waitForServer();
  const me = await send(whoAmIRequest("octopus", origin, secret));
  results.whoAmI = { status: me.status, name: readAccountName("octopus", me.body) };
  const space = "Spaces-1";
  try { results.license = (await api("GET", "/api/licenses/licenses-current-status"))?.EffectiveEdition ?? "unknown"; } catch (e) { results.license = String(e).slice(0, 200); }
  const env = await api("POST", `/api/${space}/environments`, { Name: "Production" });
  const groups = await api("GET", `/api/${space}/projectgroups/all`);
  const lifecycles = await api("GET", `/api/${space}/lifecycles/all`);
  const project = await api("POST", `/api/${space}/projects`, { Name: "V19 live", ProjectGroupId: groups[0].Id, LifecycleId: lifecycles[0].Id });
  const dp = await api("GET", `/api/${space}/deploymentprocesses/${project.DeploymentProcessId}`);
  dp.Steps = [{ Name: "Approved in V19", Condition: "Success", StartTrigger: "StartAfterPrevious", PackageRequirement: "LetOctopusDecide", Properties: {}, Actions: [{ Name: "Approved in V19", ActionType: "Octopus.Manual", Properties: { "Octopus.Action.Manual.Instructions": "V19 decides this step. Do not approve by hand.", "Octopus.Action.Manual.BlockConcurrentDeployments": "False" }, Environments: [], ExcludedEnvironments: [], Channels: [], TenantTags: [] }] }];
  await api("PUT", `/api/${space}/deploymentprocesses/${project.DeploymentProcessId}`, dp);
  results.proceed = await deployAndDecide(space, project.Id, env.Id, "1.0.0", "succeeded");
  results.abort = await deployAndDecide(space, project.Id, env.Id, "1.0.1", "failed");
  const ok = (results.proceed as { finalTaskState: string }).finalTaskState === "Success" && (results.abort as { finalTaskState: string }).finalTaskState === "Failed";
  results.passed = ok;
  console.log("OCTOPUS_LIVE_RESULT " + JSON.stringify(results));
  if (!ok) process.exitCode = 1;
}
main().catch((e) => { console.log("OCTOPUS_LIVE_RESULT " + JSON.stringify({ ...results, error: String(e?.message ?? e).slice(0, 600) })); process.exitCode = 1; });
