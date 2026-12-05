// Live test of V19's Azure DevOps completion call against the real test org (v19-ci-sandbox/v19-live).
// The test PAT only has Build scope, so instead of an environment check this queues the existing
// agentless pipeline whose server task waits, then sends V19's own TaskCompleted request to that task.
// Only the Authorization header differs: a PAT uses Basic, a real check sends a job token used as Bearer.
import { azureCompletionRequest, parseAzurePlanUrl, type AzureCheckCallback } from "../../lib/externalGates/azureDevOpsCheck";

const raw = process.env.AZ_SECRET ?? "";
const pat = raw.trim().startsWith("{") ? (JSON.parse(raw).token as string) : raw;
const org = "https://dev.azure.com/v19-ci-sandbox";
const basic = "Basic " + Buffer.from(":" + pat).toString("base64");
const H = { Authorization: basic, "Content-Type": "application/json", Accept: "application/json" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const out: Record<string, unknown> = {};

async function api(method: string, path: string, body?: unknown) {
  const r = await fetch(`${org}${path}`, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
}

async function main() {
  const pipelines = (await api("GET", "/v19-live/_apis/pipelines?api-version=7.1")).value as { id: number; name: string }[];
  const target = pipelines.find((p) => p.name === "v19-live-fail")!;
  const run = await api("POST", `/v19-live/_apis/pipelines/${target.id}/runs?api-version=7.1`, {});
  out.buildId = run.id;
  const build = await api("GET", `/v19-live/_apis/build/builds/${run.id}?api-version=7.1`);
  const planId = build.orchestrationPlan?.planId ?? build.plans?.[0]?.planId;
  const project = build.project.id;
  let task: { id: string; parentId: string; name: string } | undefined;
  let timelineId = "";
  for (let i = 0; i < 60 && !task; i++) {
    await sleep(5000);
    try {
      const tl = await api("GET", `/v19-live/_apis/build/builds/${run.id}/timeline?api-version=7.1`);
      timelineId = tl.id;
      task = (tl.records as { id: string; parentId: string; type: string; state: string; name: string }[]).find((r) => r.type === "Task" && r.state === "inProgress");
    } catch { /* timeline not ready */ }
  }
  if (!task) throw new Error("no waiting server task found");
  out.task = task.name;
  const plan = parseAzurePlanUrl(`${org}/`);
  if (!plan) throw new Error("parseAzurePlanUrl refused the real collection URL");
  const cb: AzureCheckCallback = { planUrl: plan.planUrl, organization: plan.organization, projectId: project, hubName: "build", planId, jobId: task.parentId, timelineId, taskInstanceId: task.id, authToken: "unused", buildId: String(run.id) } as AzureCheckCallback;
  const req = azureCompletionRequest(cb, "succeeded");
  req.init.headers.Authorization = basic;
  const sent = await fetch(req.url, req.init);
  out.completionStatus = sent.status;
  if (!sent.ok) out.completionError = (await sent.text()).slice(0, 400);
  let finalB: { status: string; result?: string } = { status: "?" };
  for (let i = 0; i < 36; i++) { await sleep(5000); finalB = await api("GET", `/v19-live/_apis/build/builds/${run.id}?api-version=7.1`); if (finalB.status === "completed") break; }
  out.buildStatus = finalB.status; out.buildResult = finalB.result;
  out.passed = sent.ok && finalB.result === "succeeded";
  console.log("AZURE_LIVE_RESULT " + JSON.stringify(out));
  if (!out.passed) process.exitCode = 1;
}
main().catch((e) => { console.log("AZURE_LIVE_RESULT " + JSON.stringify({ ...out, error: String(e?.message ?? e).slice(0, 500) })); process.exitCode = 1; });
