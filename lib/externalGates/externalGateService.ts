import "server-only";
import { after } from "next/server";
import { prisma } from "@/lib/db";
import { encryptScopedCredential, decryptScopedCredential } from "@/lib/security/credentialVault";
import { encryptSecretValue, decryptSecretValue } from "@/lib/security/customerKeyServer";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { createGatewayRequest, getGatewayRequest, type GatewayCaller } from "@/lib/agentGateway/gatewayService";
import {
  AZURE_TOKEN_LIFETIME_MS, azureCompletionRequest, isAzureGuid, azureExternalKey, gateResultFor, parseAzureCheckHeaders, retryDelayMs,
  type AzureCheckCallback, type GateResult,
} from "./azureDevOpsCheck";
import { GITLAB_GATE_LIFETIME_MS, GITLAB_TERMINAL, gitlabApprovalRequest, gitlabExternalKey, gitlabOrigin, parseGitlabDeploymentEvent, type GitlabCallback } from "./gitlabDeployment";
import { checkWebhookDestination } from "@/lib/webhooks/selectDeliveriesForEvent";
import { parseTfApplyQuestion, tfApplyExternalKey } from "@/lib/tfPlan/tfApplyGate";
import { abandonExternalGateClaims, externalGateLaneTurn, finishExternalGateClaims, markExternalGateStarted } from "@/lib/deployLanes/laneStore";
import {
  APPROVAL_GATE_LIFETIME_MS, harnessDecisionRequest, harnessExternalKey, httpsOrigin, octopusExternalKey, octopusListRequest, octopusResponsibleRequest, octopusSubmitRequest,
  parseHarnessWaiting, parseOctopusWaiting, pickOctopusIntervention, readAccountName, whoAmIRequest,
  type ApprovalProvider, type ConnectionSecret, type HarnessWaiting, type OctopusWaiting,
} from "./harnessOctopus";

/**
 * IO boundary for native deploy gating in other CI/CD systems. A deployment
 * there becomes an ordinary Agent gateway request, so the same rules decide it
 * as for GitHub and agents: environment approver groups, approval levels, two
 * people, separation of duties, freezes and expiry. Once that request settles,
 * V19 reports the decision back to the waiting deployment.
 */

const PROVIDER = "azure_devops" as const;
const PROVIDER_LABEL: Record<string, string> = { azure_devops: "Azure DevOps", gitlab: "GitLab", harness: "Harness", octopus: "Octopus Deploy", kubernetes: "Kubernetes", terraform: "Terraform" };
const MAX_ATTEMPTS = 12;
const LEASE_MS = 2 * 60_000;

type GateRow = NonNullable<Awaited<ReturnType<typeof prisma.externalDeployGate.findFirst>>>;

const vaultContext = (organizationId: string, externalKey: string, provider: string = PROVIDER) => `external-deploy-gate:${organizationId}:${provider}:${externalKey}`;
export const gateVaultContext = vaultContext;
import { connectionVaultContext } from "./gateConnectionContext";
import { kubernetesWorkloadKey, parseKubernetesWaiting } from "./kubernetesGate";
export { connectionVaultContext };

/** Sends the decision to the provider. "unreadable" when the stored callback or token can't be used. */
async function sendReport(gate: GateRow, result: GateResult, reason: string, fetchImpl: typeof fetch): Promise<{ error: string | null } | "unreadable"> {
  // Kubernetes asks V19 from inside the cluster; there is nothing to send, the next question reads the answer.
  // Terraform CI asks the same way (POST /api/v1/gates/terraform).
  if (gate.provider === "kubernetes" || gate.provider === "terraform") return { error: null };
  let url: string; let init: RequestInit;
  try {
    const plain = decryptScopedCredential(gate.callbackEncrypted, vaultContext(gate.organizationId, gate.externalKey, gate.provider));
    if (gate.provider === "gitlab") {
      const cb = JSON.parse(plain) as GitlabCallback;
      const conn = await prisma.externalGateConnection.findFirst({ where: { id: cb.connectionId, organizationId: gate.organizationId, provider: "gitlab", revokedAt: null } });
      if (!conn || conn.baseUrl !== cb.origin) return "unreadable";
      const token = await decryptSecretValue(gate.organizationId, conn.tokenEncrypted, connectionVaultContext(gate.organizationId, "gitlab", conn.baseUrl));
      const comment = result === "succeeded" ? `Approved in V19 (request ${gate.gatewayRequestId}).` : `Not approved in V19: ${reason.replace(/_/g, " ")} (request ${gate.gatewayRequestId}).`;
      ({ url, init } = gitlabApprovalRequest(cb, token, result, comment));
      // The name could point somewhere private by now; check again before sending the token.
      const destination = await checkWebhookDestination(url);
      if (!destination.ok) return { error: `gitlab_address_${destination.reason ?? "refused"}` };
    } else if (gate.provider === "harness" || gate.provider === "octopus") {
      return await sendApprovalDecision(gate, JSON.parse(plain) as ApprovalCallback, result, reason, fetchImpl);
    } else {
      ({ url, init } = azureCompletionRequest(JSON.parse(plain) as AzureCheckCallback, result));
    }
  } catch { return "unreadable"; }
  try {
    const res = await fetchImpl(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(10_000) });
    return { error: res.ok ? null : `${gate.provider}_http_${res.status}` };
  } catch { return { error: `${gate.provider}_unreachable` }; }
}

interface ApprovalCallback { origin: string; connectionId: string; harness?: HarnessWaiting; octopus?: OctopusWaiting }

const decisionComment = (gate: GateRow, result: GateResult, reason: string) => result === "succeeded" ? `Approved in V19 (request ${gate.gatewayRequestId}).` : `Not approved in V19: ${reason.replace(/_/g, " ")} (request ${gate.gatewayRequestId}).`;

/** Reads a connection's secret for the provider; null when disconnected or unreadable. */
async function connectionSecret(organizationId: string, provider: string, id: string, origin: string): Promise<ConnectionSecret | null> {
  const conn = await prisma.externalGateConnection.findFirst({ where: { id, organizationId, provider, revokedAt: null } });
  if (!conn || conn.baseUrl !== origin) return null;
  const plain = await decryptSecretValue(organizationId, conn.tokenEncrypted, connectionVaultContext(organizationId, provider, conn.baseUrl));
  return provider === "gitlab" ? { token: plain } : JSON.parse(plain) as ConnectionSecret;
}

/** Harness: one approval call. Octopus: find the pending manual intervention, take responsibility, submit. */
async function sendApprovalDecision(gate: GateRow, cb: ApprovalCallback, result: GateResult, reason: string, fetchImpl: typeof fetch): Promise<{ error: string | null } | "unreadable"> {
  const secret = await connectionSecret(gate.organizationId, gate.provider, cb.connectionId, cb.origin).catch(() => null);
  if (!secret) return "unreadable";
  const destination = await checkWebhookDestination(cb.origin);
  if (!destination.ok) return { error: `${gate.provider}_address_${destination.reason ?? "refused"}` };
  const call = async (r: { url: string; init: RequestInit }) => fetchImpl(r.url, { ...r.init, redirect: "manual", signal: AbortSignal.timeout(10_000) });
  const comment = decisionComment(gate, result, reason);
  try {
    if (gate.provider === "harness" && cb.harness) {
      const res = await call(harnessDecisionRequest(cb.origin, secret, cb.harness, result, comment));
      return { error: res.ok ? null : `harness_http_${res.status}` };
    }
    if (gate.provider === "octopus" && cb.octopus) {
      const list = await call(octopusListRequest(cb.origin, secret, cb.octopus));
      if (!list.ok) return { error: `octopus_http_${list.status}` };
      const found = pickOctopusIntervention(await list.json().catch(() => null), cb.octopus.taskId);
      // The intervention may not exist yet (V19 decided before the step was reached): try again later.
      if (!found) return { error: "octopus_no_pending_intervention" };
      if (!found.hasResponsibility) {
        if (!found.canTake) return { error: "octopus_account_not_in_responsible_team" };
        const took = await call(octopusResponsibleRequest(cb.origin, secret, cb.octopus.spaceId, found.id));
        if (!took.ok) return { error: `octopus_http_${took.status}` };
      }
      const sent = await call(octopusSubmitRequest(cb.origin, secret, cb.octopus.spaceId, found.id, result, comment));
      return { error: sent.ok ? null : `octopus_http_${sent.status}` };
    }
  } catch { return { error: `${gate.provider}_unreachable` }; }
  return "unreadable";
}

async function audit(organizationId: string, kind: string, subjectId: string, summary: string) {
  try { await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "external_deploy_gate", subjectId, summary, actorUserId: null }); } catch { /* best-effort */ }
}

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/**
 * Azure DevOps called the check. Creates (or reuses) the V19 request for this
 * deployment and remembers how to report back. Never reports here: the route
 * must answer Azure within 3 seconds, so reporting happens right after.
 */
export async function openAzureDevOpsGate(caller: GatewayCaller, getHeader: (name: string) => string | null, rawBody: unknown, query: { environment?: string | null }, now = new Date()) {
  const headers = parseAzureCheckHeaders(getHeader);
  if (!headers.ok) return { ok: false as const, error: headers.error, status: 400 };
  const cb = headers.value;
  const body = (rawBody && typeof rawBody === "object" && !Array.isArray(rawBody) ? rawBody : {}) as Record<string, unknown>;
  const environment = text(body.environment, 80) ?? text(query.environment, 80);
  if (!environment) return { ok: false as const, error: "environment_required", status: 400 };
  const externalKey = azureExternalKey(cb);

  // Azure retries a check evaluation it didn't hear back from; the same evaluation is one gate.
  const existing = await prisma.externalDeployGate.findUnique({ where: { provider_externalKey: { provider: PROVIDER, externalKey } } });
  if (existing) {
    if (existing.organizationId !== caller.organizationId) return { ok: false as const, error: "check_belongs_to_another_workspace", status: 409 };
    return { ok: true as const, gate: existing, created: false };
  }

  const run = cb.buildId ? `run ${cb.buildId}` : `plan ${cb.planId.slice(0, 8)}`;
  const pipeline = text(body.pipeline, 120);
  const target = text(body.target, 300) ?? `Azure DevOps ${cb.organization}${pipeline ? ` / ${pipeline}` : ""} ${run}`;
  const summary = text(body.summary, 2000) ?? `Azure DevOps deployment to ${environment}${pipeline ? ` from ${pipeline}` : ""} (${run}). The pipeline waits on its environment check until V19 decides.`;
  const changedFiles = Array.isArray(body.changedFiles) ? body.changedFiles : undefined;
  const request = await createGatewayRequest(caller, { agentName: "azure-devops", actionKind: "deploy", environment, target, summary, ...(changedFiles ? { changedFiles } : {}) }, now);
  if (!request.ok) return { ok: false as const, error: request.error, status: request.error === "too_many_pending_requests" ? 429 : 400 };

  const label = `${cb.organization} · ${pipeline ?? "pipeline"} · ${run}`.slice(0, 200);
  try {
    const gate = await prisma.externalDeployGate.create({ data: {
      organizationId: caller.organizationId, apiKeyId: caller.apiKeyId, gatewayRequestId: request.request.id, provider: PROVIDER, externalKey,
      callbackEncrypted: encryptScopedCredential(JSON.stringify(cb), vaultContext(caller.organizationId, externalKey)),
      label, expiresAt: new Date(now.getTime() + AZURE_TOKEN_LIFETIME_MS),
    } });
    await audit(caller.organizationId, "external_gate.opened", gate.id, `Azure DevOps deployment to ${environment} is waiting on V19 (${label})`);
    return { ok: true as const, gate, created: true, request: request.request };
  } catch {
    // Two deliveries of the same evaluation raced; the other one stored it.
    const raced = await prisma.externalDeployGate.findUnique({ where: { provider_externalKey: { provider: PROVIDER, externalKey } } });
    if (raced && raced.organizationId === caller.organizationId) return { ok: true as const, gate: raced, created: false };
    return { ok: false as const, error: "gate_not_saved", status: 500 };
  }
}

export type SettleOutcome = "waiting" | "reported" | "retry" | "gave_up" | "skipped";

async function giveUp(gate: GateRow, now: Date, reason: string): Promise<SettleOutcome> {
  await prisma.externalDeployGate.updateMany({ where: { id: gate.id, state: "waiting" }, data: { state: "gave_up", lastError: reason, updatedAt: now } });
  await abandonExternalGateClaims(gate.organizationId, gate.id, `V19 stopped reporting to ${PROVIDER_LABEL[gate.provider] ?? gate.provider} (${reason.replace(/_/g, " ")})`, now);
  await audit(gate.organizationId, "external_gate.gave_up", gate.id, `stopped reporting to ${PROVIDER_LABEL[gate.provider] ?? gate.provider} (${reason}); the deployment stays held there until it times out or someone acts (${gate.label})`);
  return "gave_up";
}

/** Reports the decision for one waiting gate, if the linked request has settled. Safe to call concurrently. */
export async function settleGate(gate: GateRow, now = new Date(), fetchImpl: typeof fetch = fetch): Promise<SettleOutcome> {
  if (gate.state !== "waiting") return "skipped";
  if (gate.expiresAt.getTime() <= now.getTime()) return giveUp(gate, now, "job_token_expired");
  const view = await getGatewayRequest({ organizationId: gate.organizationId, apiKeyId: gate.apiKeyId }, gate.gatewayRequestId);
  const result: GateResult | "wait" = view ? gateResultFor(view) : "failed";
  // Approved: with one deploy at a time on its environment, it also waits for its turn in the lane.
  // Not for a Terraform apply: it runs inside a V19 deploy (or CI) that already holds or never needed the lane,
  // and waiting for the lane here would wait on itself.
  const lane = result === "succeeded" && gate.provider !== "terraform" ? await externalGateLaneTurn(gate, now) : null;
  if (result === "wait" || lane?.kind === "wait") {
    // Held by the production guard: say why on the gate, and audit it once when the hold starts.
    const guardHeld = view?.reason === "production_guard_holds";
    if (guardHeld && gate.lastError !== "production_guard_holds") {
      await audit(gate.organizationId, "guard.external_held", gate.id, `production guard holds the ${PROVIDER_LABEL[gate.provider] ?? gate.provider} deployment (${gate.label}): ${"guard" in view && view.guard ? view.guard.message : "production isn't healthy"}`);
    }
    // Held by the deploy calendar's slot rule: the same, once per hold.
    const slotHeld = view?.reason === "deploy_slot_holds";
    if (slotHeld && gate.lastError !== "deploy_slot_holds") {
      await audit(gate.organizationId, "deploy_calendar.external_held", gate.id, `the ${PROVIDER_LABEL[gate.provider] ?? gate.provider} deployment (${gate.label}) waits for a booked slot: ${"slot" in view && view.slot ? view.slot.message : "the environment takes deploys only in a booked slot"}`);
    }
    const held = guardHeld ? "production_guard_holds" : slotHeld ? "deploy_slot_holds" : null;
    // Touch it so the sweeper rotates through every waiting gate.
    await prisma.externalDeployGate.updateMany({ where: { id: gate.id, state: "waiting" }, data: { updatedAt: now, lastError: held ?? (gate.lastError === "production_guard_holds" || gate.lastError === "deploy_slot_holds" ? null : gate.lastError) } }).catch(() => null);
    return "waiting";
  }

  // Lease the row so two runs never post twice.
  const claimed = await prisma.externalDeployGate.updateMany({ where: { id: gate.id, state: "waiting", nextAttemptAt: { lte: now } }, data: { nextAttemptAt: new Date(now.getTime() + LEASE_MS) } });
  if (claimed.count !== 1) return "skipped";

  const sent = await sendReport(gate, result, view?.reason ?? "request_not_found", fetchImpl);
  if (sent === "unreadable") return giveUp(gate, now, "callback_unreadable");
  const error = sent.error;
  if (!error) {
    await prisma.externalDeployGate.update({ where: { id: gate.id }, data: { state: "reported", result, reportedAt: now, attempts: { increment: 1 }, lastError: null } });
    await audit(gate.organizationId, "external_gate.reported", gate.id, `told ${PROVIDER_LABEL[gate.provider] ?? gate.provider} the deployment ${result === "succeeded" ? "may go ahead" : "may not go ahead"} (${gate.label})`);
    if (lane?.kind === "go") await markExternalGateStarted(gate.organizationId, lane.claimId, now);
    return "reported";
  }
  const attempts = gate.attempts + 1;
  if (attempts >= MAX_ATTEMPTS) { await prisma.externalDeployGate.update({ where: { id: gate.id }, data: { attempts } }); return giveUp(gate, now, error); }
  await prisma.externalDeployGate.update({ where: { id: gate.id }, data: { attempts, lastError: error, nextAttemptAt: new Date(now.getTime() + retryDelayMs(attempts)) } });
  return "retry";
}

/** Settles one gate by id (a deploy lane gave it its turn). */
export async function settleGateById(gateId: string, now = new Date()): Promise<SettleOutcome> {
  const gate = await prisma.externalDeployGate.findFirst({ where: { id: gateId, state: "waiting" } });
  return gate ? settleGate(gate, now) : "skipped";
}

/** Called right after a person decides a request, so the waiting deployment hears at once. Best-effort. */
export async function settleGatesForRequest(organizationId: string, gatewayRequestId: string, now = new Date()) {
  try {
    const gates = await prisma.externalDeployGate.findMany({ where: { organizationId, gatewayRequestId, state: "waiting" }, take: 20 });
    for (const gate of gates) await settleGate(gate, now).catch(() => "skipped");
  } catch { /* the sweeper catches up */ }
}

/** Cron: reports settled decisions, retries failed reports and gives up on expired job tokens. */
export async function sweepExternalGates(now = new Date(), signal?: AbortSignal) {
  const gates = await prisma.externalDeployGate.findMany({ where: { state: "waiting", nextAttemptAt: { lte: now } }, orderBy: { updatedAt: "asc" }, take: 200 });
  const counts: Record<SettleOutcome, number> = { waiting: 0, reported: 0, retry: 0, gave_up: 0, skipped: 0 };
  for (const gate of gates) {
    if (signal?.aborted) break;
    counts[await settleGate(gate, now).catch((): SettleOutcome => "skipped")] += 1;
  }
  return counts;
}

/** Recent gates for the cockpit list. Never returns the stored callback. */
export async function listExternalGates(organizationId: string) {
  const rows = await prisma.externalDeployGate.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, provider: true, label: true, state: true, result: true, gatewayRequestId: true, lastError: true, createdAt: true, reportedAt: true } });
  return rows;
}

/** Settles a request's waiting gates after the response is sent; outside a request (tests, scripts) it runs in the background. */
export function settleGatesAfterResponse(organizationId: string, gatewayRequestId: string) {
  const run = () => settleGatesForRequest(organizationId, gatewayRequestId);
  try { after(run); } catch { void run(); }
}

/**
 * GitLab sent a Deployment webhook. A blocked deployment becomes a V19 request
 * (once per deployment); a deployment that finished or was cancelled in GitLab
 * stops any waiting gate. The V19 environment is the GitLab environment's name
 * unless the webhook URL names one with ?environment=.
 */
async function readGitlabDeployment(organizationId: string, connection: { baseUrl: string; tokenEncrypted: string }, projectId: number, deploymentId: number, fetchImpl: typeof fetch): Promise<{ ok: true; status: string; environment: string; sha: string | null } | { ok: false; error: string }> {
  try {
    const token = await decryptSecretValue(organizationId, connection.tokenEncrypted, connectionVaultContext(organizationId, "gitlab", connection.baseUrl));
    const destination = await checkWebhookDestination(connection.baseUrl);
    if (!destination.ok) return { ok: false, error: `gitlab_address_${destination.reason ?? "refused"}` };
    const res = await fetchImpl(`${connection.baseUrl}/api/v4/projects/${projectId}/deployments/${deploymentId}`, { headers: { "PRIVATE-TOKEN": token }, redirect: "manual", signal: AbortSignal.timeout(5_000) });
    if (!res.ok) return { ok: false, error: `gitlab_http_${res.status}` };
    const body = await res.json() as { status?: unknown; sha?: unknown; environment?: { name?: unknown } };
    if (typeof body.status !== "string" || typeof body.environment?.name !== "string") return { ok: false, error: "gitlab_deployment_unreadable" };
    return { ok: true, status: body.status, environment: body.environment.name, sha: typeof body.sha === "string" && /^[0-9a-f]{7,64}$/i.test(body.sha) ? body.sha.toLowerCase() : null };
  } catch { return { ok: false, error: "gitlab_unreachable" }; }
}

export async function receiveGitlabDeployment(caller: GatewayCaller, rawBody: unknown, query: { environment?: string | null }, now = new Date(), fetchImpl: typeof fetch = fetch) {
  const parsed = parseGitlabDeploymentEvent(rawBody);
  if (!parsed.ok) return parsed.error === "not_a_deployment_event" ? { ok: true as const, ignored: "not_a_deployment_event" } : { ok: false as const, error: parsed.error, status: 400 };
  const d = parsed.value;
  const externalKey = gitlabExternalKey(d);
  const existing = await prisma.externalDeployGate.findUnique({ where: { provider_externalKey: { provider: "gitlab", externalKey } } });
  if (existing && existing.organizationId !== caller.organizationId) return { ok: false as const, error: "deployment_belongs_to_another_workspace", status: 409 };

  if (GITLAB_TERMINAL.has(d.status)) {
    if (existing?.state === "waiting") {
      await prisma.externalDeployGate.updateMany({ where: { id: existing.id, state: "waiting" }, data: { state: "gave_up", lastError: `deployment_${d.status}_in_gitlab` } });
      await audit(caller.organizationId, "external_gate.closed", existing.id, `GitLab deployment ${d.status} before V19 reported (${existing.label})`);
      await abandonExternalGateClaims(caller.organizationId, existing.id, `the deployment was ${d.status} in GitLab`, now);
    } else if (existing?.state === "reported") {
      // GitLab says when the deployment ends, so its hold on the environment ends right then.
      await finishExternalGateClaims(caller.organizationId, [existing.id], d.status === "success" ? "finished in GitLab" : `ended in GitLab (${d.status})`, now).catch(() => 0);
    }
    return { ok: true as const, ignored: `deployment_${d.status}` };
  }
  if (d.status !== "blocked") return { ok: true as const, ignored: `deployment_${d.status}` };
  if (existing) return { ok: true as const, gate: existing, created: false };

  const connection = await prisma.externalGateConnection.findFirst({ where: { organizationId: caller.organizationId, provider: "gitlab", baseUrl: d.origin, revokedAt: null }, select: { id: true, baseUrl: true, tokenEncrypted: true } });
  if (!connection) return { ok: false as const, error: "gitlab_not_connected", status: 409 };
  // Don't trust the webhook body for what people approve: read the deployment from GitLab itself.
  const verified = await readGitlabDeployment(caller.organizationId, connection, d.projectId, d.deploymentId, fetchImpl);
  if (!verified.ok) return { ok: false as const, error: verified.error, status: 502 };
  if (verified.status !== "blocked" || verified.environment !== d.environment) return { ok: false as const, error: "deployment_not_blocked_in_gitlab", status: 409 };
  if (verified.sha) d.sha = verified.sha;

  const environment = text(query.environment, 80) ?? d.environment.slice(0, 80);
  const target = `${d.projectPath}${d.sha ? `@${d.sha.slice(0, 12)}` : ""} → ${d.environment}`.slice(0, 300);
  const summary = `GitLab deployment ${d.deploymentId} of ${d.projectPath} to ${d.environment}${d.commitTitle ? `: ${d.commitTitle}` : ""}${d.triggeredBy ? ` (started by ${d.triggeredBy} in GitLab)` : ""}. The job waits for its protected environment approval until V19 decides.`;
  const request = await createGatewayRequest(caller, { agentName: "gitlab", actionKind: "deploy", environment, target, summary }, now);
  if (!request.ok) return { ok: false as const, error: request.error, status: request.error === "too_many_pending_requests" ? 429 : 400 };

  const cb: GitlabCallback = { origin: d.origin, projectId: d.projectId, deploymentId: d.deploymentId, connectionId: connection.id };
  const label = `${d.projectPath} · ${d.environment} · deployment ${d.deploymentId}`.slice(0, 200);
  try {
    const gate = await prisma.externalDeployGate.create({ data: {
      organizationId: caller.organizationId, apiKeyId: caller.apiKeyId, gatewayRequestId: request.request.id, provider: "gitlab", externalKey,
      callbackEncrypted: encryptScopedCredential(JSON.stringify(cb), vaultContext(caller.organizationId, externalKey, "gitlab")),
      label, expiresAt: new Date(now.getTime() + GITLAB_GATE_LIFETIME_MS),
    } });
    await audit(caller.organizationId, "external_gate.opened", gate.id, `GitLab deployment to ${d.environment} is waiting on V19 (${label})`);
    return { ok: true as const, gate, created: true };
  } catch {
    const raced = await prisma.externalDeployGate.findUnique({ where: { provider_externalKey: { provider: "gitlab", externalKey } } });
    if (raced && raced.organizationId === caller.organizationId) return { ok: true as const, gate: raced, created: false };
    return { ok: false as const, error: "gate_not_saved", status: 500 };
  }
}

/** The workspace's GitLab approver connections, without tokens. */
export async function listGateConnections(organizationId: string) {
  return prisma.externalGateConnection.findMany({ where: { organizationId, revokedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, provider: true, baseUrl: true, accountName: true, createdAt: true } });
}

/**
 * Connects a GitLab instance: checks the address is public, checks the token
 * against GitLab (GET /api/v4/user) and stores it encrypted. Owner/admin only (the route checks).
 */
export async function connectGitlab(input: { organizationId: string; userId: string; baseUrl: unknown; token: unknown }, deps: { fetchImpl?: typeof fetch; checkDestination?: (url: string) => Promise<{ ok: boolean; reason?: string }> } = {}) {
  const origin = gitlabOrigin(input.baseUrl);
  if (!origin) return { ok: false as const, error: "invalid_gitlab_address" };
  if (typeof input.token !== "string" || !/^[!-~]{8,500}$/.test(input.token)) return { ok: false as const, error: "invalid_token" };
  const destination = await (deps.checkDestination ?? ((u: string) => checkWebhookDestination(u, { requireResolvable: true })))(origin);
  if (!destination.ok) return { ok: false as const, error: `gitlab_address_${destination.reason ?? "refused"}` };
  let accountName: string;
  try {
    const res = await (deps.fetchImpl ?? fetch)(`${origin}/api/v4/user`, { headers: { "PRIVATE-TOKEN": input.token }, redirect: "manual", signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return { ok: false as const, error: res.status === 401 ? "gitlab_token_rejected" : `gitlab_http_${res.status}` };
    const user = await res.json().catch(() => null) as { username?: unknown } | null;
    if (typeof user?.username !== "string" || !user.username) return { ok: false as const, error: "gitlab_user_unreadable" };
    accountName = user.username.slice(0, 80);
  } catch { return { ok: false as const, error: "gitlab_unreachable" }; }
  const tokenEncrypted = await encryptSecretValue(input.organizationId, input.token, connectionVaultContext(input.organizationId, "gitlab", origin));
  const row = await prisma.externalGateConnection.upsert({
    where: { organizationId_provider_baseUrl: { organizationId: input.organizationId, provider: "gitlab", baseUrl: origin } },
    create: { organizationId: input.organizationId, provider: "gitlab", baseUrl: origin, tokenEncrypted, accountName, createdByUserId: input.userId },
    update: { tokenEncrypted, accountName, createdByUserId: input.userId, revokedAt: null },
    select: { id: true, provider: true, baseUrl: true, accountName: true, createdAt: true },
  });
  await audit(input.organizationId, "external_gate.connected", row.id, `connected GitLab ${origin} as approver ${accountName}`);
  return { ok: true as const, connection: row };
}

export async function disconnectGitlab(organizationId: string, id: string) {
  const r = await prisma.externalGateConnection.updateMany({ where: { id, organizationId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (r.count === 1) await audit(organizationId, "external_gate.disconnected", id, "disconnected a GitLab approver connection");
  return r.count === 1;
}

/**
 * A Harness HTTP step or an Octopus script step told V19 a run is waiting on
 * its approval. Opens (or reuses) the V19 request for it. The V19 environment
 * is ?environment=, else the body's environment.
 */
export async function openApprovalGate(provider: ApprovalProvider, caller: GatewayCaller, rawBody: unknown, query: { environment?: string | null }, now = new Date()) {
  const connection = await prisma.externalGateConnection.findFirst({ where: { organizationId: caller.organizationId, provider, revokedAt: null }, orderBy: { createdAt: "asc" }, select: { id: true, baseUrl: true } });
  if (!connection) return { ok: false as const, error: `${provider}_not_connected`, status: 409 };
  const origin = connection.baseUrl;
  let externalKey: string; let cb: ApprovalCallback; let environment: string | null; let target: string; let summary: string; let label: string;
  if (provider === "harness") {
    const p = parseHarnessWaiting(rawBody);
    if (!p.ok) return { ok: false as const, error: p.error, status: 400 };
    const w = p.value;
    externalKey = harnessExternalKey(origin, w); cb = { origin, connectionId: connection.id, harness: w };
    environment = text(query.environment, 80) ?? w.environment;
    const what = w.service ?? w.pipeline ?? "pipeline";
    target = `Harness ${w.orgIdentifier}/${w.projectIdentifier} ${what}${w.commit ? `@${w.commit.slice(0, 12)}` : ""}`.slice(0, 300);
    summary = `Harness deployment of ${what} to ${environment ?? "an environment"} (execution ${w.executionId}). It waits on its Harness Approval step until V19 decides.`;
    label = `${w.projectIdentifier} · ${what} · ${w.executionId.slice(0, 12)}`;
  } else {
    const p = parseOctopusWaiting(rawBody);
    if (!p.ok) return { ok: false as const, error: p.error, status: 400 };
    const w = p.value;
    externalKey = octopusExternalKey(origin, w); cb = { origin, connectionId: connection.id, octopus: w };
    environment = text(query.environment, 80) ?? w.environment;
    target = `Octopus ${w.project ?? "project"}${w.release ? ` ${w.release}` : ""} (${w.taskId})`.slice(0, 300);
    summary = `Octopus Deploy deployment of ${w.project ?? "a project"}${w.release ? ` release ${w.release}` : ""} to ${environment ?? "an environment"} (${w.taskId}). It waits on a manual intervention until V19 decides.`;
    label = `${w.project ?? "project"}${w.release ? ` ${w.release}` : ""} · ${w.taskId}`;
  }
  if (!environment) return { ok: false as const, error: "environment_required", status: 400 };

  const existing = await prisma.externalDeployGate.findUnique({ where: { provider_externalKey: { provider, externalKey } } });
  if (existing) return existing.organizationId === caller.organizationId ? { ok: true as const, gate: existing, created: false } : { ok: false as const, error: "run_belongs_to_another_workspace", status: 409 };

  const request = await createGatewayRequest(caller, { agentName: provider, actionKind: "deploy", environment, target, summary }, now);
  if (!request.ok) return { ok: false as const, error: request.error, status: request.error === "too_many_pending_requests" ? 429 : 400 };
  try {
    const gate = await prisma.externalDeployGate.create({ data: {
      organizationId: caller.organizationId, apiKeyId: caller.apiKeyId, gatewayRequestId: request.request.id, provider, externalKey,
      callbackEncrypted: encryptScopedCredential(JSON.stringify(cb), vaultContext(caller.organizationId, externalKey, provider)),
      label: label.slice(0, 200), expiresAt: new Date(now.getTime() + APPROVAL_GATE_LIFETIME_MS),
    } });
    await audit(caller.organizationId, "external_gate.opened", gate.id, `${PROVIDER_LABEL[provider]} deployment to ${environment} is waiting on V19 (${gate.label})`);
    return { ok: true as const, gate, created: true };
  } catch {
    const raced = await prisma.externalDeployGate.findUnique({ where: { provider_externalKey: { provider, externalKey } } });
    if (raced && raced.organizationId === caller.organizationId) return { ok: true as const, gate: raced, created: false };
    return { ok: false as const, error: "gate_not_saved", status: 500 };
  }
}

/**
 * Connects Harness or Octopus Deploy: checks the address is public, checks the
 * service account's key with the tool and stores it encrypted. Owner/admin only (the route checks).
 */
export async function connectApprovalProvider(provider: ApprovalProvider, input: { organizationId: string; userId: string; baseUrl: unknown; token: unknown; account?: unknown }, deps: { fetchImpl?: typeof fetch; checkDestination?: (url: string) => Promise<{ ok: boolean; reason?: string }> } = {}) {
  const origin = httpsOrigin(input.baseUrl);
  if (!origin) return { ok: false as const, error: "invalid_address" };
  if (typeof input.token !== "string" || !/^[!-~]{8,1000}$/.test(input.token)) return { ok: false as const, error: "invalid_token" };
  const account = provider === "harness" ? (typeof input.account === "string" && /^[A-Za-z0-9_-]{4,64}$/.test(input.account) ? input.account : null) : undefined;
  if (account === null) return { ok: false as const, error: "invalid_account_id" };
  const destination = await (deps.checkDestination ?? ((u: string) => checkWebhookDestination(u, { requireResolvable: true })))(origin);
  if (!destination.ok) return { ok: false as const, error: `address_${destination.reason ?? "refused"}` };
  const secret: ConnectionSecret = { token: input.token, ...(account ? { account } : {}) };
  let accountName: string;
  try {
    const who = whoAmIRequest(provider, origin, secret);
    const res = await (deps.fetchImpl ?? fetch)(who.url, { ...who.init, redirect: "manual", signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return { ok: false as const, error: res.status === 401 || res.status === 403 ? "token_rejected" : `http_${res.status}` };
    const name = readAccountName(provider, await res.json().catch(() => null));
    if (!name) return { ok: false as const, error: "account_unreadable" };
    accountName = name;
  } catch { return { ok: false as const, error: "unreachable" }; }
  const tokenEncrypted = await encryptSecretValue(input.organizationId, JSON.stringify(secret), connectionVaultContext(input.organizationId, provider, origin));
  // One connection per tool per workspace: a new address replaces the old one.
  await prisma.externalGateConnection.updateMany({ where: { organizationId: input.organizationId, provider, revokedAt: null, NOT: { baseUrl: origin } }, data: { revokedAt: new Date() } });
  const row = await prisma.externalGateConnection.upsert({
    where: { organizationId_provider_baseUrl: { organizationId: input.organizationId, provider, baseUrl: origin } },
    create: { organizationId: input.organizationId, provider, baseUrl: origin, tokenEncrypted, accountName, createdByUserId: input.userId },
    update: { tokenEncrypted, accountName, createdByUserId: input.userId, revokedAt: null },
    select: { id: true, provider: true, baseUrl: true, accountName: true, createdAt: true },
  });
  await audit(input.organizationId, "external_gate.connected", row.id, `connected ${PROVIDER_LABEL[provider]} ${origin} as approver ${accountName}`);
  return { ok: true as const, connection: row };
}

/** Disconnects any provider's approver connection. */
export async function disconnectGateConnection(organizationId: string, id: string) {
  const r = await prisma.externalGateConnection.updateMany({ where: { id, organizationId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (r.count === 1) await audit(organizationId, "external_gate.disconnected", id, "disconnected an approver connection");
  return r.count === 1;
}

/**
 * A pipeline's last step says its deploy finished: the hold its run had on the V19 environment ends.
 * GitLab needs no call (its Deployment webhook says so). Azure DevOps names the run by
 * {"planId": "$(System.PlanId)"}; Harness by its executionId, orgIdentifier and projectIdentifier;
 * Octopus by taskId and spaceId. Only runs this workspace gated, that V19 already let go, are matched.
 */
export async function finishExternalRun(provider: string, caller: GatewayCaller, rawBody: unknown, now = new Date()) {
  const body = (rawBody && typeof rawBody === "object" && !Array.isArray(rawBody) ? rawBody : {}) as Record<string, unknown>;
  const outcome = body.result === "failed" ? "failed" : body.result === undefined || body.result === "succeeded" ? "succeeded" : null;
  if (!outcome) return { ok: false as const, error: "invalid_result", status: 400 };
  let match: { externalKey: string } | { externalKey: { startsWith: string } };
  if (provider === "azure_devops") {
    const planId = typeof body.planId === "string" ? body.planId.trim().toLowerCase() : "";
    if (!isAzureGuid(planId)) return { ok: false as const, error: "invalid_plan_id", status: 400 };
    match = { externalKey: { startsWith: `${planId}:` } };
  } else if (provider === "harness" || provider === "octopus") {
    const connection = await prisma.externalGateConnection.findFirst({ where: { organizationId: caller.organizationId, provider, revokedAt: null }, orderBy: { createdAt: "asc" }, select: { baseUrl: true } });
    if (!connection) return { ok: false as const, error: `${provider}_not_connected`, status: 409 };
    if (provider === "harness") {
      const p = parseHarnessWaiting(body);
      if (!p.ok) return { ok: false as const, error: p.error, status: 400 };
      match = { externalKey: { startsWith: harnessExternalKey(connection.baseUrl, { ...p.value, callbackId: null }) } };
    } else {
      const p = parseOctopusWaiting(body);
      if (!p.ok) return { ok: false as const, error: p.error, status: 400 };
      match = { externalKey: octopusExternalKey(connection.baseUrl, p.value) };
    }
  } else if (provider === "kubernetes") {
    const p = parseKubernetesWaiting(body);
    if (!p.ok) return { ok: false as const, error: p.error, status: 400 };
    match = { externalKey: { startsWith: `${kubernetesWorkloadKey(p.value)}@${p.value.revision}#` } };
  } else if (provider === "terraform") {
    // The same body CI asked with: records whether the approved plan applied (no lane hold to end).
    const p = parseTfApplyQuestion(body);
    if (!p.ok) return { ok: false as const, error: p.error, status: 400 };
    match = { externalKey: tfApplyExternalKey(caller.organizationId, p.value) };
  } else {
    return { ok: false as const, error: "unknown_provider", status: 404 };
  }
  const gates = await prisma.externalDeployGate.findMany({ where: { organizationId: caller.organizationId, provider, state: "reported", result: "succeeded", ...match }, select: { id: true, label: true }, take: 20 });
  const words = outcome === "succeeded" ? `finished in ${PROVIDER_LABEL[provider]}` : `failed in ${PROVIDER_LABEL[provider]}`;
  const freed = await finishExternalGateClaims(caller.organizationId, gates.map((g) => g.id), words, now);
  for (const g of gates) await audit(caller.organizationId, "external_gate.finished", g.id, `${PROVIDER_LABEL[provider]} said the deployment ${outcome === "succeeded" ? "finished" : "failed"} (${g.label})`);
  return { ok: true as const, runs: gates.length, freed };
}
