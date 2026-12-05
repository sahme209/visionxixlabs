/**
 * Pure kernel for V19 gating Harness and Octopus Deploy deployments.
 *
 * Both work the same way. A step in the pipeline or deployment process tells
 * V19 which run is waiting (an HTTP step in Harness, a script step in
 * Octopus). The run then waits on an approval that only a V19 service account
 * can give: a Harness Approval step, or an Octopus manual intervention whose
 * responsible team holds that account. When V19's rules decide, V19 approves
 * or rejects through the tool's own API as that account. No I/O here.
 */

export type ApprovalProvider = "harness" | "octopus";
export type GateResult = "succeeded" | "failed";

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const short = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.trim().length <= max ? v.trim() : null);

/** https origin, no credentials or privileged ports; lower-cased. */
export function httpsOrigin(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 300) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  if (u.port && Number(u.port) < 1024) return null;
  return u.origin.toLowerCase();
}

export interface HarnessWaiting { executionId: string; orgIdentifier: string; projectIdentifier: string; callbackId: string | null; pipeline: string | null; service: string | null; commit: string | null; environment: string | null }
export interface OctopusWaiting { taskId: string; spaceId: string; project: string | null; release: string | null; environment: string | null }

/** Body a Harness HTTP step sends: {executionId, orgIdentifier, projectIdentifier, callbackId?, pipeline?, service?, commit?, environment?}. */
export function parseHarnessWaiting(raw: unknown): { ok: true; value: HarnessWaiting } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "invalid_body" };
  const b = raw as Record<string, unknown>;
  const executionId = typeof b.executionId === "string" && ID.test(b.executionId) ? b.executionId : null;
  const orgIdentifier = typeof b.orgIdentifier === "string" && ID.test(b.orgIdentifier) ? b.orgIdentifier : null;
  const projectIdentifier = typeof b.projectIdentifier === "string" && ID.test(b.projectIdentifier) ? b.projectIdentifier : null;
  if (!executionId || !orgIdentifier || !projectIdentifier) return { ok: false, error: "missing_harness_ids" };
  // An unexpanded "<+pipeline.executionId>" means the step's expressions are wrong; caught by ID above.
  const callbackId = b.callbackId === undefined || b.callbackId === "" ? null : typeof b.callbackId === "string" && ID.test(b.callbackId) ? b.callbackId : undefined;
  if (callbackId === undefined) return { ok: false, error: "invalid_callback_id" };
  const commit = typeof b.commit === "string" && /^[0-9a-f]{7,64}$/i.test(b.commit) ? b.commit.toLowerCase() : null;
  return { ok: true, value: { executionId, orgIdentifier, projectIdentifier, callbackId, commit, pipeline: short(b.pipeline, 120), service: short(b.service, 120), environment: short(b.environment, 80) } };
}

/** Body an Octopus script step sends: {taskId: "#{Octopus.Task.Id}", spaceId: "#{Octopus.Space.Id}", project?, release?, environment?}. */
export function parseOctopusWaiting(raw: unknown): { ok: true; value: OctopusWaiting } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "invalid_body" };
  const b = raw as Record<string, unknown>;
  const taskId = typeof b.taskId === "string" && /^ServerTasks-\d{1,12}$/.test(b.taskId) ? b.taskId : null;
  const spaceId = typeof b.spaceId === "string" && /^Spaces-\d{1,9}$/.test(b.spaceId) ? b.spaceId : null;
  if (!taskId || !spaceId) return { ok: false, error: "missing_octopus_ids" };
  return { ok: true, value: { taskId, spaceId, project: short(b.project, 120), release: short(b.release, 60), environment: short(b.environment, 80) } };
}

export const harnessExternalKey = (origin: string, w: HarnessWaiting) => `${origin}:${w.orgIdentifier}:${w.projectIdentifier}:${w.executionId}:${w.callbackId ?? ""}`;
export const octopusExternalKey = (origin: string, w: OctopusWaiting) => `${origin}:${w.spaceId}:${w.taskId}`;

/** What a stored connection holds (encrypted): the service account's key, plus the Harness account id. */
export interface ConnectionSecret { token: string; account?: string }

type Req = { url: string; init: { method: "GET" | "POST" | "PUT"; headers: Record<string, string>; body?: string } };

/** Approve or reject a waiting Harness Approval step (API v1 approvals on an execution). */
export function harnessDecisionRequest(origin: string, secret: ConnectionSecret, w: Pick<HarnessWaiting, "executionId" | "orgIdentifier" | "projectIdentifier" | "callbackId">, result: GateResult, comment: string): Req {
  const q = w.callbackId ? `?callback_id=${encodeURIComponent(w.callbackId)}` : "";
  return {
    url: `${origin}/gateway/pipeline/api/v1/orgs/${encodeURIComponent(w.orgIdentifier)}/projects/${encodeURIComponent(w.projectIdentifier)}/approvals/execution/${encodeURIComponent(w.executionId)}${q}`,
    init: { method: "POST", headers: { "Content-Type": "application/json", "Harness-Account": secret.account ?? "", "x-api-key": secret.token }, body: JSON.stringify({ action: result === "succeeded" ? "APPROVE" : "REJECT", comments: comment.slice(0, 1000) }) },
  };
}

const octopusHeaders = (secret: ConnectionSecret) => ({ "Content-Type": "application/json", "X-Octopus-ApiKey": secret.token });

/** Pending interruptions for one task. */
export function octopusListRequest(origin: string, secret: ConnectionSecret, w: Pick<OctopusWaiting, "spaceId" | "taskId">): Req {
  return { url: `${origin}/api/${w.spaceId}/interruptions?regarding=${encodeURIComponent(w.taskId)}&pendingOnly=true&take=30`, init: { method: "GET", headers: octopusHeaders(secret) } };
}

/** The one pending manual intervention on this task, if any. */
export function pickOctopusIntervention(body: unknown, taskId: string): { id: string; canTake: boolean; hasResponsibility: boolean } | null {
  const items = (body && typeof body === "object" ? (body as { Items?: unknown }).Items : null);
  if (!Array.isArray(items)) return null;
  const found = items.filter((i): i is Record<string, unknown> => !!i && typeof i === "object" && (i as Record<string, unknown>).IsPending === true && (i as Record<string, unknown>).TaskId === taskId && (i as Record<string, unknown>).Type === "ManualIntervention");
  if (found.length !== 1 || typeof found[0].Id !== "string" || !/^Interruptions-\d{1,12}$/.test(found[0].Id)) return null;
  return { id: found[0].Id, canTake: found[0].CanTakeResponsibility === true, hasResponsibility: found[0].HasResponsibility === true };
}

export function octopusResponsibleRequest(origin: string, secret: ConnectionSecret, spaceId: string, interruptionId: string): Req {
  return { url: `${origin}/api/${spaceId}/interruptions/${interruptionId}/responsible`, init: { method: "PUT", headers: octopusHeaders(secret) } };
}

export function octopusSubmitRequest(origin: string, secret: ConnectionSecret, spaceId: string, interruptionId: string, result: GateResult, comment: string): Req {
  return {
    url: `${origin}/api/${spaceId}/interruptions/${interruptionId}/submit`,
    init: { method: "POST", headers: octopusHeaders(secret), body: JSON.stringify({ Id: interruptionId, SpaceId: spaceId, Result: result === "succeeded" ? "Proceed" : "Abort", Notes: comment.slice(0, 1000) }) },
  };
}

/** Who the key belongs to, to show on the connection. */
export function whoAmIRequest(provider: ApprovalProvider, origin: string, secret: ConnectionSecret): Req {
  return provider === "harness"
    ? { url: `${origin}/ng/api/user/currentUser?accountIdentifier=${encodeURIComponent(secret.account ?? "")}`, init: { method: "GET", headers: { "x-api-key": secret.token, "Harness-Account": secret.account ?? "" } } }
    : { url: `${origin}/api/users/me`, init: { method: "GET", headers: { "X-Octopus-ApiKey": secret.token } } };
}

export function readAccountName(provider: ApprovalProvider, body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const pick = (o: Record<string, unknown>, ...keys: string[]) => keys.map((k) => o[k]).find((v): v is string => typeof v === "string" && v.length > 0) ?? null;
  if (provider === "harness") { const d = (b.data && typeof b.data === "object" ? b.data : {}) as Record<string, unknown>; return pick(d, "email", "name", "uuid")?.slice(0, 80) ?? null; }
  return pick(b, "Username", "DisplayName", "Id")?.slice(0, 80) ?? null;
}

/** V19 keeps trying for the request's 24 hours plus slack for freezes ending. */
export const APPROVAL_GATE_LIFETIME_MS = 72 * 60 * 60 * 1000;
