/**
 * Pure kernel for V19's Azure DevOps environment check.
 *
 * Azure DevOps runs an "Invoke REST API" check on an environment before a
 * deployment job starts. In callback mode it calls V19 with the pipeline's
 * plan headers and waits; V19 later reports the decision by posting a
 * TaskCompleted event to the plan's events endpoint with the job token Azure
 * sent. No I/O here: parsing, validation, the completion request and the
 * mapping from a V19 decision to a check result.
 */

export interface AzureCheckCallback {
  /** https://dev.azure.com/{org}/ or https://{org}.visualstudio.com/ */
  planUrl: string;
  organization: string;
  projectId: string;
  hubName: "build" | "release";
  planId: string;
  jobId: string;
  timelineId: string | null;
  taskInstanceId: string;
  authToken: string;
  buildId: string | null;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isAzureGuid = (v: string) => GUID.test(v);
const ORG = /^[A-Za-z0-9][A-Za-z0-9-]{0,49}$/;

/**
 * Only Azure DevOps' own hosts are accepted, so a caller can never make V19
 * post a job token (or anything else) to another address.
 */
export function parseAzurePlanUrl(raw: string | null): { planUrl: string; organization: string } | null {
  if (!raw || raw.length > 200) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash) return null;
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);
  if (host === "dev.azure.com" && parts.length === 1 && ORG.test(parts[0])) return { planUrl: `https://dev.azure.com/${parts[0]}/`, organization: parts[0] };
  const legacy = host.match(/^([a-z0-9][a-z0-9-]{0,49})\.visualstudio\.com$/);
  if (legacy && parts.length === 0) return { planUrl: `https://${legacy[1]}.visualstudio.com/`, organization: legacy[1] };
  return null;
}

/** Reads the headers Azure DevOps sends in callback mode. Header names are case-insensitive. */
export function parseAzureCheckHeaders(get: (name: string) => string | null): { ok: true; value: AzureCheckCallback } | { ok: false; error: string } {
  const plan = parseAzurePlanUrl(get("planurl"));
  if (!plan) return { ok: false, error: "invalid_plan_url" };
  const guid = (name: string) => { const v = get(name)?.trim() ?? ""; return GUID.test(v) ? v.toLowerCase() : null; };
  const projectId = guid("projectid"); const planId = guid("planid"); const jobId = guid("jobid"); const taskInstanceId = guid("taskinstanceid");
  if (!projectId || !planId || !jobId || !taskInstanceId) return { ok: false, error: "missing_plan_headers" };
  const hub = get("hubname")?.trim().toLowerCase();
  if (hub !== "build" && hub !== "release") return { ok: false, error: "invalid_hub_name" };
  const token = get("authtoken")?.trim() ?? "";
  // An unexpanded "$(system.AccessToken)" means the check's headers are set up wrong.
  if (token.length < 20 || token.length > 8000 || /\s|^\$\(/.test(token)) return { ok: false, error: "missing_auth_token" };
  const timelineRaw = get("timelineid")?.trim() ?? "";
  const buildRaw = get("buildid")?.trim() ?? "";
  return { ok: true, value: {
    ...plan, projectId, hubName: hub, planId, jobId, taskInstanceId, authToken: token,
    timelineId: GUID.test(timelineRaw) ? timelineRaw.toLowerCase() : null,
    buildId: /^\d{1,12}$/.test(buildRaw) ? buildRaw : null,
  } };
}

/** Unique per check evaluation: the same evaluation retried by Azure maps to one gate. */
export const azureExternalKey = (cb: Pick<AzureCheckCallback, "planId" | "taskInstanceId">) => `${cb.planId}:${cb.taskInstanceId}`;

export type GateResult = "succeeded" | "failed";

/** The POST that tells Azure DevOps the check passed or failed. */
export function azureCompletionRequest(cb: AzureCheckCallback, result: GateResult): { url: string; init: { method: "POST"; headers: Record<string, string>; body: string } } {
  return {
    url: `${cb.planUrl}${cb.projectId}/_apis/distributedtask/hubs/${cb.hubName}/plans/${cb.planId}/events?api-version=7.1`,
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cb.authToken}` },
      body: JSON.stringify({ name: "TaskCompleted", taskId: cb.taskInstanceId, jobId: cb.jobId, result }),
    },
  };
}

/**
 * Maps the V19 decision on the linked request to what Azure should do.
 * "wait" keeps the deployment held: still waiting for a person, or approved
 * but inside a deployment freeze (it passes once the freeze ends) or held by the production guard (it passes once
 * production is healthy again) or by the deploy calendar's slot rule (it passes once a slot that covers it is open).
 * "production_guard_refuses" (Watch or on-call missing) reports a failure.
 */
export function gateResultFor(view: { status: string; mayProceed: boolean; reason: string }): GateResult | "wait" {
  if (view.mayProceed) return "succeeded";
  if (view.reason === "awaiting_approval" || view.reason === "deployment_freeze_active" || view.reason === "production_guard_holds" || view.reason === "deploy_slot_holds") return "wait";
  return "failed";
}

/**
 * Azure's "Generic" service connection sends a username and password as Basic
 * auth. V19 accepts its API key as the password (any username) and as a Bearer.
 */
export function apiKeyAuthorization(header: string | null): string | null {
  if (!header) return null;
  const bearer = header.match(/^Bearer\s+(\S+)$/i);
  if (bearer) return `Bearer ${bearer[1]}`;
  const basic = header.match(/^Basic\s+([A-Za-z0-9+/=]{4,2000})$/i);
  if (!basic) return null;
  let decoded: string;
  try { decoded = Buffer.from(basic[1], "base64").toString("utf8"); } catch { return null; }
  const colon = decoded.indexOf(":");
  const password = colon >= 0 ? decoded.slice(colon + 1) : "";
  return password && !/\s/.test(password) ? `Bearer ${password}` : null;
}

/** Retry delay after a failed report: 1, 2, 4 … minutes, at most 30. */
export const retryDelayMs = (attempts: number) => Math.min(30, 2 ** Math.max(0, attempts - 1)) * 60_000;

/** Azure's job token lasts about 48 hours; V19 stops trying a little before. */
export const AZURE_TOKEN_LIFETIME_MS = 47 * 60 * 60 * 1000;
