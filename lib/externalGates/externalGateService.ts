import "server-only";
import { after } from "next/server";
import { prisma } from "@/lib/db";
import { encryptScopedCredential, decryptScopedCredential } from "@/lib/security/credentialVault";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { createGatewayRequest, getGatewayRequest, type GatewayCaller } from "@/lib/agentGateway/gatewayService";
import {
  AZURE_TOKEN_LIFETIME_MS, azureCompletionRequest, azureExternalKey, gateResultFor, parseAzureCheckHeaders, retryDelayMs,
  type AzureCheckCallback, type GateResult,
} from "./azureDevOpsCheck";

/**
 * IO boundary for native deploy gating in other CI/CD systems. A deployment
 * there becomes an ordinary Agent gateway request, so the same rules decide it
 * as for GitHub and agents: environment approver groups, approval levels, two
 * people, separation of duties, freezes and expiry. Once that request settles,
 * V19 reports the decision back to the waiting deployment.
 */

const PROVIDER = "azure_devops" as const;
const MAX_ATTEMPTS = 12;
const LEASE_MS = 2 * 60_000;

type GateRow = NonNullable<Awaited<ReturnType<typeof prisma.externalDeployGate.findFirst>>>;

const vaultContext = (organizationId: string, externalKey: string) => `external-deploy-gate:${organizationId}:${PROVIDER}:${externalKey}`;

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
  await audit(gate.organizationId, "external_gate.gave_up", gate.id, `stopped reporting to Azure DevOps (${reason}); the check fails on its own timeout (${gate.label})`);
  return "gave_up";
}

/** Reports the decision for one waiting gate, if the linked request has settled. Safe to call concurrently. */
export async function settleGate(gate: GateRow, now = new Date(), fetchImpl: typeof fetch = fetch): Promise<SettleOutcome> {
  if (gate.state !== "waiting") return "skipped";
  if (gate.expiresAt.getTime() <= now.getTime()) return giveUp(gate, now, "job_token_expired");
  const view = await getGatewayRequest({ organizationId: gate.organizationId, apiKeyId: gate.apiKeyId }, gate.gatewayRequestId);
  const result: GateResult | "wait" = view ? gateResultFor(view) : "failed";
  if (result === "wait") {
    // Touch it so the sweeper rotates through every waiting gate.
    await prisma.externalDeployGate.updateMany({ where: { id: gate.id, state: "waiting" }, data: { updatedAt: now } }).catch(() => null);
    return "waiting";
  }

  // Lease the row so two runs never post twice.
  const claimed = await prisma.externalDeployGate.updateMany({ where: { id: gate.id, state: "waiting", nextAttemptAt: { lte: now } }, data: { nextAttemptAt: new Date(now.getTime() + LEASE_MS) } });
  if (claimed.count !== 1) return "skipped";

  let cb: AzureCheckCallback;
  try { cb = JSON.parse(decryptScopedCredential(gate.callbackEncrypted, vaultContext(gate.organizationId, gate.externalKey))) as AzureCheckCallback; }
  catch { return giveUp(gate, now, "callback_unreadable"); }

  const { url, init } = azureCompletionRequest(cb, result);
  let error: string | null = null;
  try {
    const res = await fetchImpl(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(10_000) });
    if (!res.ok) error = `azure_http_${res.status}`;
  } catch { error = "azure_unreachable"; }

  if (!error) {
    await prisma.externalDeployGate.update({ where: { id: gate.id }, data: { state: "reported", result, reportedAt: now, attempts: { increment: 1 }, lastError: null } });
    await audit(gate.organizationId, "external_gate.reported", gate.id, `told Azure DevOps the deployment check ${result === "succeeded" ? "passed" : "failed"} (${gate.label})`);
    return "reported";
  }
  const attempts = gate.attempts + 1;
  if (attempts >= MAX_ATTEMPTS) { await prisma.externalDeployGate.update({ where: { id: gate.id }, data: { attempts } }); return giveUp(gate, now, error); }
  await prisma.externalDeployGate.update({ where: { id: gate.id }, data: { attempts, lastError: error, nextAttemptAt: new Date(now.getTime() + retryDelayMs(attempts)) } });
  return "retry";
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
